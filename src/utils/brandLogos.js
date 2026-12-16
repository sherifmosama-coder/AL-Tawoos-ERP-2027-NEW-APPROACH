/**
 * Brand logo URL resolver aligned with active UI / printout language.
 * - Arabic printouts use the vector Arabic logo (`/logo.svg`).
 * - English printouts use the English "Al Tawoos" logo (`/logo-en.png`).
 */
export function getCompanyLogoSrc(isAr = true, origin = '') {
  const path = isAr ? '/logo.svg' : '/logo-en.png';
  return origin ? `${origin}${path}` : path;
}

export function getCompanyLogoFallbackSrc(isAr = true, origin = '') {
  const path = isAr ? '/logo-inverted.svg' : '/logo.svg';
  return origin ? `${origin}${path}` : path;
}
