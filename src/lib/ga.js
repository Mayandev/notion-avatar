// Never include checkout references or auth codes in manual page views.
export const pageview = (url) => {
  if (typeof window === 'undefined' || typeof window.gtag !== 'function') {
    return;
  }
  try {
    const path = url.split(/[?#]/)[0];
    window.gtag('config', process.env.NEXT_PUBLIC_GOOGLE_ANALYTICS, {
      page_path: path,
      page_location: window.location.origin + path,
    });
  } catch {
    // Tracking is optional.
  }
};

export const event = ({ action, params }) => {
  if (typeof window === 'undefined' || typeof window.gtag !== 'function') {
    return;
  }
  try {
    window.gtag('event', action, params);
  } catch {
    // A blocked tag must not interrupt generation, checkout or downloads.
  }
};
