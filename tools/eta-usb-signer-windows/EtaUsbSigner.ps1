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
    # Prefer Egyptian CA / Egypt Trust / MCDR / Token certificates when multiple exist
    $preferred = $certs | Where-Object {
        $_.Issuer -match "Egypt Trust|MCDR|SNS|Egypt|SEAL|Seal" -or
        $_.Subject -match "SERIALNUMBER=|OID\.2\.5\.4\.97="
    } | Sort-Object NotAfter -Descending | Select-Object -First 1
    if ($preferred) { return $preferred }
    return ($certs | Sort-Object NotAfter -Descending | Select-Object -First 1)
}

function New-CadesBesSignatureBase64 {
    param(
        [Parameter(Mandatory = $true)][string]$CanonicalPayload,
        [Parameter(Mandatory = $true)][System.Security.Cryptography.X509Certificates.X509Certificate2]$Certificate
    )

    [byte[]]$utf8Bytes = [System.Text.Encoding]::UTF8.GetBytes($CanonicalPayload)
    $contentInfo = New-Object System.Security.Cryptography.Pkcs.ContentInfo -ArgumentList (, $utf8Bytes)
    $signedCms = New-Object System.Security.Cryptography.Pkcs.SignedCms -ArgumentList $contentInfo, $true
    $cmsSigner = New-Object System.Security.Cryptography.Pkcs.CmsSigner -ArgumentList ([System.Security.Cryptography.Pkcs.SubjectIdentifierType]::IssuerAndSerialNumber), $Certificate
    $cmsSigner.IncludeOption = [System.Security.Cryptography.X509Certificates.X509IncludeOption]::EndCertOnly
    $cmsSigner.DigestAlgorithm = New-Object System.Security.Cryptography.Oid("2.16.840.1.101.3.4.2.1") # SHA-256

    # Build signing-certificate-v2 (EssCertIDv2) attribute (OID 1.2.840.113549.1.9.16.2.47) per ETA CAdES-BES spec
    $sha256 = [System.Security.Cryptography.SHA256]::Create()
    [byte[]]$certHash = $sha256.ComputeHash($Certificate.RawData)
    $sha256.Dispose()

    # ASN.1 DER encode:
    # SigningCertificateV2 ::= SEQUENCE { certs SEQUENCE OF ESSCertIDv2 }
    # ESSCertIDv2 ::= SEQUENCE { hashAlgorithm AlgorithmIdentifier DEFAULT sha256, certHash OCTET STRING }
    # Since sha-256 is default in ESSCertIDv2, minimal valid ESSCertIDv2 = SEQUENCE { OCTET STRING(32 bytes) }
    [byte[]]$octetTag = [byte[]]@(0x04, [byte]$certHash.Length) + $certHash
    [byte[]]$essCertIdSeq = [byte[]]@(0x30, [byte]$octetTag.Length) + $octetTag
    [byte[]]$certsSeq = [byte[]]@(0x30, [byte]$essCertIdSeq.Length) + $essCertIdSeq
    [byte[]]$signingCertV2Seq = [byte[]]@(0x30, [byte]$certsSeq.Length) + $certsSeq

    $signingCertOid = New-Object System.Security.Cryptography.Oid("1.2.840.113549.1.9.16.2.47")
    $signingCertAttr = New-Object System.Security.Cryptography.AsnEncodedData -ArgumentList $signingCertOid, $signingCertV2Seq
    $null = $cmsSigner.SignedAttributes.Add((New-Object System.Security.Cryptography.Pkcs.Pkcs9AttributeObject($signingCertAttr)))

    # Add signingTime
    $null = $cmsSigner.SignedAttributes.Add((New-Object System.Security.Cryptography.Pkcs.Pkcs9SigningTime([DateTime]::UtcNow)))

    # Compute signature (prompts USB Token middleware for PIN if not cached)
    $signedCms.ComputeSignature($cmsSigner, $false)
    $encoded = $signedCms.Encode()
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
