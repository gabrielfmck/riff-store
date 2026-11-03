// Fotos em WebP: quando o navegador aceita WebP e existe um .webp ao lado do .jpg pedido,
// entrega o WebP (bem menor) no mesmo endereço. Os caminhos no banco e no HTML continuam .jpg,
// e uma imagem nova cadastrada sem a versão WebP segue funcionando normalmente.
const fs = require('fs');
const path = require('path');

const FOTO = /^\/img\/[\w/.-]+\.jpe?g$/i;
const existe = new Map(); // cache: caminho do .webp -> true/false

module.exports = function servirWebp(pastaPublica) {
  return (req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !FOTO.test(req.path) || req.path.includes('..')) return next();
    res.vary('Accept');
    if (!/image\/webp/.test(req.get('accept') || '')) return next();
    const webp = req.path.replace(/\.jpe?g$/i, '.webp');
    if (!existe.has(webp)) existe.set(webp, fs.existsSync(path.join(pastaPublica, webp)));
    if (existe.get(webp)) req.url = webp + req.url.slice(req.path.length);
    next();
  };
};
