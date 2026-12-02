<#
.SYNOPSIS
    Al Tawoos ERP — Local Windows USB e-Token (CAdES-BES) Signing Bridge for Egypt ETA v1.0
.DESCRIPTION
    Starts a local loopback HTTP service on http://127.0.0.1:18499/ that the ERP web app calls
    during Production (v1.0) ETA invoice approval & submission.
    It accesses the physical USB e-Token certificate installed in Cert:\CurrentUser\My via Windows
    Cryptography (.NET SignedCms + EssCertIDv2 / CAdES-BES) — triggering the USB token PIN prompt
    once per session/document as configured by your token middleware (Egypt Trust / MCDR / eFinance).
#>

param(
    [int]$Port = 18499,
    [string]$TaxRegistrationNumber = ""
)

$ErrorActionPreference = "Stop"

try {
    Add-Type -AssemblyName System.Security
} catch {
    Write-Warning "Could not load System.Security assembly: $_"
}

function Get-EtaSigningCertificates {
    $now = Get-Date
    $certs = Get-ChildItem -Path Cert:\CurrentUser\My | Where-Object {
        $_.HasPrivateKey -and $_.NotAfter -gt $now -and $_.NotBefore -le $now
    }
    return @($certs)
}

function Select-BestEtaCertificate {
    param([string]$PreferredThumbprint = "")
    $certs = Get-EtaSigningCertificates
    if ($certs.Count -eq 0) {
        return $null
    }
    if ($PreferredThumbprint) {
        $match = $certs | Where-Object { $_.Thumbprint -ieq $PreferredThumbprint } | Select-Object -First 1
        if ($match) { return $match }
    }
    # Prioritize Egyptian taxpayer e-Seal certs (OID.2.5.4.97=VATEG-...) first
    $vategMatch = $certs | Where-Object {
        $_.Subject -match "OID\.2\.5\.4\.97=VATEG-"
    } | Sort-Object NotAfter -Descending | Select-Object -First 1
    if ($vategMatch) { return $vategMatch }
    # Otherwise prefer Egyptian CA / Egypt Trust / MCDR / Token certificates when multiple exist
    $preferred = $certs | Where-Object {
        $_.Issuer -match "Egypt Trust|MCDR|SNS|Egypt|SEAL|Seal" -or
        $_.Subject -match "SERIALNUMBER=|OID\.2\.5\.4\.97="
    } | Sort-Object NotAfter -Descending | Select-Object -First 1
    if ($preferred) { return $preferred }
    return ($certs | Sort-Object NotAfter -Descending | Select-Object -First 1)
}

function New-DerLength {
    param([int]$Length)
    if ($Length -lt 128) {
        return , [byte[]]@([byte]$Length)
    } elseif ($Length -lt 256) {
        return , [byte[]]@(0x81, [byte]$Length)
    } else {
        return , [byte[]]@(0x82, [byte](($Length -shr 8) -band 0xFF), [byte]($Length -band 0xFF))
    }
}

function New-DerTlv {
    param(
        [byte]$Tag,
        [byte[]]$Value
    )
    [byte[]]$lenBytes = New-DerLength -Length $Value.Length
    $ms = New-Object System.IO.MemoryStream
    $ms.WriteByte($Tag)
    $ms.Write($lenBytes, 0, $lenBytes.Length)
    if ($Value.Length -gt 0) {
        $ms.Write($Value, 0, $Value.Length)
    }
    [byte[]]$out = $ms.ToArray()
    $ms.Dispose()
    return , $out
}

function Join-ByteArrays {
    param(
        [byte[]]$First,
        [byte[]]$Second
    )
    $ms = New-Object System.IO.MemoryStream
    if ($First -and $First.Length -gt 0) {
        $ms.Write($First, 0, $First.Length)
    }
    if ($Second -and $Second.Length -gt 0) {
        $ms.Write($Second, 0, $Second.Length)
    }
    [byte[]]$out = $ms.ToArray()
    $ms.Dispose()
    return , $out
}

function New-CadesBesSignatureBase64 {
    param(
        [Parameter(Mandatory = $true)][string]$CanonicalPayload,
        [Parameter(Mandatory = $true)][System.Security.Cryptography.X509Certificates.X509Certificate2]$Certificate
    )

    [byte[]]$utf8Bytes = [System.Text.Encoding]::UTF8.GetBytes($CanonicalPayload)

    # Egypt ETA / ITIDA CAdES-BES spec mandates:
    # - encapContentInfo.eContentType = 1.2.840.113549.1.7.5 (pkcs7-digestData), SignedData.version = 3
    # - Detached signature (no encapsulated eContent)
    # - messageDigest = SHA-256(UTF-8 canonical string)
    $digestedDataOid = New-Object System.Security.Cryptography.Oid("1.2.840.113549.1.7.5")
    $contentInfo = New-Object System.Security.Cryptography.Pkcs.ContentInfo -ArgumentList $digestedDataOid, $utf8Bytes
    $signedCms = New-Object System.Security.Cryptography.Pkcs.SignedCms -ArgumentList $contentInfo, $true
    $cmsSigner = New-Object System.Security.Cryptography.Pkcs.CmsSigner -ArgumentList ([System.Security.Cryptography.Pkcs.SubjectIdentifierType]::IssuerAndSerialNumber), $Certificate
    $cmsSigner.IncludeOption = [System.Security.Cryptography.X509Certificates.X509IncludeOption]::EndCertOnly
    $cmsSigner.DigestAlgorithm = New-Object System.Security.Cryptography.Oid("2.16.840.1.101.3.4.2.1") # SHA-256

    # Build RFC 5035 signing-certificate-v2 (ESSCertIDv2 + IssuerSerial) attribute (OID 1.2.840.113549.1.9.16.2.47)
    $sha256 = [System.Security.Cryptography.SHA256]::Create()
    [byte[]]$certHash = $sha256.ComputeHash($Certificate.RawData)
    $sha256.Dispose()

    [byte[]]$certHashTlv = New-DerTlv -Tag 0x04 -Value $certHash

    # IssuerSerial ::= SEQUENCE { issuer GeneralNames, serialNumber INTEGER }
    [byte[]]$issuerRaw = $Certificate.IssuerName.RawData
    [byte[]]$dirNameTlv = New-DerTlv -Tag 0xA4 -Value $issuerRaw
    [byte[]]$generalNamesTlv = New-DerTlv -Tag 0x30 -Value $dirNameTlv

    [byte[]]$serialBe = $Certificate.GetSerialNumber()
    [Array]::Reverse($serialBe)
    $firstNonZero = 0
    while ($firstNonZero -lt ($serialBe.Length - 1) -and $serialBe[$firstNonZero] -eq 0x00) {
        $firstNonZero++
    }
    if ($firstNonZero -gt 0) {
        [byte[]]$serialBe = [byte[]]$serialBe[$firstNonZero..($serialBe.Length - 1)]
    }
    if (($serialBe[0] -band 0x80) -ne 0) {
        [byte[]]$serialBe = Join-ByteArrays -First ([byte[]]@(0x00)) -Second $serialBe
    }
    [byte[]]$serialTlv = New-DerTlv -Tag 0x02 -Value $serialBe

    [byte[]]$issuerSerialBody = Join-ByteArrays -First $generalNamesTlv -Second $serialTlv
    [byte[]]$issuerSerialTlv = New-DerTlv -Tag 0x30 -Value $issuerSerialBody
    [byte[]]$essCertIdBody = Join-ByteArrays -First $certHashTlv -Second $issuerSerialTlv
    [byte[]]$essCertIdSeq = New-DerTlv -Tag 0x30 -Value $essCertIdBody
    [byte[]]$certsSeq = New-DerTlv -Tag 0x30 -Value $essCertIdSeq
    [byte[]]$signingCertV2Seq = New-DerTlv -Tag 0x30 -Value $certsSeq

    $signingCertOid = New-Object System.Security.Cryptography.Oid("1.2.840.113549.1.9.16.2.47")
    $signingCertAttr = New-Object System.Security.Cryptography.AsnEncodedData -ArgumentList $signingCertOid, $signingCertV2Seq
    $null = $cmsSigner.SignedAttributes.Add((New-Object System.Security.Cryptography.Pkcs.Pkcs9AttributeObject($signingCertAttr)))

    # Add signingTime
    $null = $cmsSigner.SignedAttributes.Add((New-Object System.Security.Cryptography.Pkcs.Pkcs9SigningTime([DateTime]::UtcNow)))

    # Compute signature (prompts USB Token middleware for PIN if not cached)
    $signedCms.ComputeSignature($cmsSigner, $false)
    [byte[]]$encoded = $signedCms.Encode()

    # Diagnostic self-check: ensure detached CMS has zero encapsulated eContent
    $innerLen = -1
    $innerOid = $signedCms.ContentInfo.ContentType.Value
    try {
        $verifyCms = New-Object System.Security.Cryptography.Pkcs.SignedCms
        $verifyCms.Decode($encoded)
        $innerLen = $verifyCms.ContentInfo.Content.Length
        $innerOid = $verifyCms.ContentInfo.ContentType.Value
        if ($innerLen -gt 0) {
            throw "Generated CMS signature unexpectedly contains encapsulated content ($innerLen bytes)."
        }
    } catch {
        if ($innerLen -gt 0) { throw }
    }

    Write-Host ("  CMS Debug -> Detached={0} | ContentType={1} | EncapBytes={2} | TotalCmsBytes={3}" -f $signedCms.Detached, $innerOid, $innerLen, $encoded.Length) -ForegroundColor DarkCyan
    return [Convert]::ToBase64String($encoded)
}

function Send-JsonResponse {
    param(
        [Parameter(Mandatory = $true)]$Response,
        [int]$StatusCode = 200,
        [Parameter(Mandatory = $true)]$BodyObject
    )
    $json = ($BodyObject | ConvertTo-Json -Depth 10 -Compress)
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $Response.StatusCode = $StatusCode
    $Response.ContentType = "application/json; charset=utf-8"
    $Response.Headers["Access-Control-Allow-Origin"] = "*"
    $Response.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    $Response.Headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
    $Response.Headers["Access-Control-Allow-Private-Network"] = "true"
    $Response.ContentLength64 = $bytes.Length
    $Response.OutputStream.Write($bytes, 0, $bytes.Length)
    $Response.OutputStream.Close()
}

$prefix = "http://127.0.0.1:$Port/"
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($prefix)
$listener.Start()

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " Al Tawoos ERP - Windows USB e-Token Signing Bridge Ready" -ForegroundColor Green
Write-Host " Listening on: $prefix" -ForegroundColor White
Write-Host " Keep this window open while approving Production ETA invoices." -ForegroundColor Yellow
Write-Host " Press Ctrl+C to stop." -ForegroundColor Gray
Write-Host "============================================================" -ForegroundColor Cyan

$certsOnBoot = Get-EtaSigningCertificates
if ($certsOnBoot.Count -eq 0) {
    Write-Warning "No USB e-Token certificate detected right now in Cert:\CurrentUser\My. Plug in your USB token before signing."
} else {
    Write-Host ("Detected {0} certificate(s) with private key:" -f $certsOnBoot.Count) -ForegroundColor Green
    foreach ($c in $certsOnBoot) {
        Write-Host ("  - Subject: {0} | Issuer: {1} | Expires: {2:yyyy-MM-dd}" -f $c.Subject, $c.Issuer, $c.NotAfter)
    }
}

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $req = $context.Request
        $res = $context.Response

        try {
            if ($req.HttpMethod -eq "OPTIONS") {
                $res.StatusCode = 204
                $res.Headers["Access-Control-Allow-Origin"] = "*"
                $res.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
                $res.Headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
                $res.Headers["Access-Control-Allow-Private-Network"] = "true"
                $res.Close()
                continue
            }

            if ($req.HttpMethod -eq "GET" -and $req.Url.AbsolutePath -eq "/health") {
                $certs = Get-EtaSigningCertificates
                $selected = Select-BestEtaCertificate
                $certList = @($certs | ForEach-Object {
                    @{
                        thumbprint = $_.Thumbprint
                        subject = $_.Subject
                        issuer = $_.Issuer
                        expires = $_.NotAfter.ToString("yyyy-MM-dd")
                    }
                })
                Send-JsonResponse -Response $res -StatusCode 200 -BodyObject @{
                    ok = $true
                    service = "tawoos-eta-usb-signer"
                    version = "1.0.0"
                    tokenDetected = ($certs.Count -gt 0)
                    selectedCertificate = if ($selected) {
                        @{
                            thumbprint = $selected.Thumbprint
                            subject = $selected.Subject
                            issuer = $selected.Issuer
                            expires = $selected.NotAfter.ToString("yyyy-MM-dd")
                        }
                    } else { $null }
                    certificates = $certList
                }
                continue
            }

            if ($req.HttpMethod -eq "POST" -and $req.Url.AbsolutePath -eq "/sign") {
                $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
                $rawBody = $reader.ReadToEnd()
                $reader.Close()
                $payload = $rawBody | ConvertFrom-Json

                $canonical = [string]$payload.canonicalString
                if ([string]::IsNullOrWhiteSpace($canonical)) {
                    Send-JsonResponse -Response $res -StatusCode 400 -BodyObject @{ ok = $false; error = "canonicalString is required" }
                    continue
                }

                $preferredThumbprint = if ($payload.thumbprint) { [string]$payload.thumbprint } else { "" }
                $cert = Select-BestEtaCertificate -PreferredThumbprint $preferredThumbprint
                if (-not $cert) {
                    Send-JsonResponse -Response $res -StatusCode 404 -BodyObject @{
                        ok = $false
                        error = "No active USB e-Token certificate found in Cert:\CurrentUser\My. Insert the token and ensure its driver is running."
                    }
                    continue
                }

                $signatureBase64 = New-CadesBesSignatureBase64 -CanonicalPayload $canonical -Certificate $cert
                Write-Host ("[{0:HH:mm:ss}] Signed canonical payload ({1} chars) with {2}" -f (Get-Date), $canonical.Length, $cert.Subject) -ForegroundColor Green

                Send-JsonResponse -Response $res -StatusCode 200 -BodyObject @{
                    ok = $true
                    signatureType = "I"
                    value = $signatureBase64
                    signerSubject = $cert.Subject
                    signerThumbprint = $cert.Thumbprint
                    signedAt = [DateTime]::UtcNow.ToString("o")
                }
                continue
            }

            Send-JsonResponse -Response $res -StatusCode 404 -BodyObject @{ ok = $false; error = "Not found" }
        } catch {
            Write-Warning ("Request error: {0}" -f $_.Exception.Message)
            try {
                Send-JsonResponse -Response $res -StatusCode 500 -BodyObject @{ ok = $false; error = $_.Exception.Message }
            } catch {}
        }
    }
} finally {
    $listener.Stop()
    $listener.Close()
}
