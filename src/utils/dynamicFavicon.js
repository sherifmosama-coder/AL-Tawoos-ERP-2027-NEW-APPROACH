import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const DEFAULT_TITLE = 'Al Tawoos ERP | الطاووس';

function removeExistingIconLinks() {
  if (typeof document === 'undefined') return;
  const links = document.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]');
  links.forEach((el) => el.parentNode?.removeChild(el));
}

function appendIconLink({ href, media = '', id = '' }) {
  const link = document.createElement('link');
  link.rel = 'icon';
  link.type = 'image/svg+xml';
  link.href = href;
  if (media) link.media = media;
  if (id) link.id = id;
  document.head.appendChild(link);
}

/**
 * Restores the default Al Tawoos peacock favicon (light & dark variants) and page title.
 */
export function resetDefaultFavicon() {
  if (typeof document === 'undefined') return;
  removeExistingIconLinks();
  appendIconLink({ href: '/favicon.svg', media: '(prefers-color-scheme: light)' });
  appendIconLink({ href: '/favicon-inverted.svg', media: '(prefers-color-scheme: dark)' });
  document.title = DEFAULT_TITLE;
}

/**
 * Generates a rounded-square colored SVG favicon containing a Lucide React icon
 * and applies it alongside a matching browser tab title.
 */
export function applyModuleFavicon({
  IconComponent,
  bgColor = '#014EA8',
  title = DEFAULT_TITLE,
} = {}) {
  if (typeof document === 'undefined') return;
  document.title = title || DEFAULT_TITLE;

  if (!IconComponent) {
    resetDefaultFavicon();
    return;
  }

  try {
    const iconSvg = renderToStaticMarkup(
      React.createElement(IconComponent, {
        size: 19,
        color: '#ffffff',
        strokeWidth: 2.2,
      })
    );
    // Extract inner vector shapes from Lucide's <svg> wrapper
    const innerMatch = iconSvg.match(/<svg[^>]*>([\s\S]*?)<\/svg>/i);
    const innerContent = innerMatch ? innerMatch[1] : '';
    if (!innerContent) {
      resetDefaultFavicon();
      return;
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${bgColor}"/><g transform="translate(6.5, 6.5) scale(0.791667)" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${innerContent}</g></svg>`;
    const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

    removeExistingIconLinks();
    appendIconLink({ href: dataUri, id: 'dynamic-erp-favicon' });
  } catch (_) {
    resetDefaultFavicon();
  }
}
