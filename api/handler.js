const handle = require('../server');
module.exports = function (req, res) {
  const url = new URL(req.url, 'https://localhost');
  if (url.pathname === '/api/handler') {
    const route = url.searchParams.get('route') || '';
    url.searchParams.delete('route');
    req.url = '/api/' + route + url.search;
  }
  return handle(req, res);
};
