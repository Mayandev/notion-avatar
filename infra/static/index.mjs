// Cloudflare serves matching assets before invoking this fallback.
export default {
  fetch(request) {
    return fetch(request);
  },
};
