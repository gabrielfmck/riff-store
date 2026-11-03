/*
 * Páginas HTML com dados do banco inseridos no servidor (sem template engine).
 * produto.html recebe <title>, meta description, link canônico, Open Graph, Twitter Card e
 * os dados estruturados JSON-LD (schema.org/Product). Robôs de busca e prévias de links em
 * redes sociais leem esses dados sem executar o JavaScript da página.
 */
const fs = require('fs');
const path = require('path');
const db = require('../banco/conexao');
const { texto } = require('../utils/validacao');
const { formatarLista } = require('../utils/catalogo');

const ARQUIVO_PRODUTO = path.join(__dirname, '..', '..', 'public', 'produto.html');

// Escapa texto para uso dentro de atributos e do conteúdo HTML.
const html = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// JSON dentro de <script>: "<" vira < para que um texto como "</script>" não feche a tag.
const jsonSeguro = obj => JSON.stringify(obj).replace(/</g, '\\u003c');

// Endereço público do site (SITE_URL no .env) ou o endereço usado na requisição.
const origem = req => (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

async function paginaProduto(req, res, next) {
  try {
    const modelo = await fs.promises.readFile(ARQUIVO_PRODUTO, 'utf8');
    const slug = texto(req.query.slug, 160);
    const [[linha]] = slug
      ? await db.query(
        `SELECT p.*, c.nome AS categoria_nome, c.slug AS categoria_slug,
                (SELECT AVG(a.nota) FROM avaliacoes a WHERE a.produto_id = p.id AND a.visivel = 1) AS media_notas,
                (SELECT COUNT(*) FROM avaliacoes a WHERE a.produto_id = p.id AND a.visivel = 1) AS total_avaliacoes
           FROM produtos p JOIN categorias c ON c.id = p.categoria_id
          WHERE p.slug = ? AND p.ativo = 1`, [slug])
      : [[]];
    // Produto inexistente: entrega a página como está (o JavaScript mostra "não encontrado").
    if (!linha) return res.type('html').send(modelo);

    const [p] = await formatarLista(db, [linha]);
    const base = origem(req);
    const url = `${base}/produto.html?slug=${encodeURIComponent(p.slug)}`;
    const imagem = `${base}/${p.imagem}`;
    const titulo = `${p.nome} | Riff Store`;
    const descricao = p.descricao.length > 155 ? `${p.descricao.slice(0, 152).trimEnd()}...` : p.descricao;

    const dados = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: p.nome,
      description: p.descricao,
      image: p.galeria.map(g => `${base}/${g}`),
      sku: `RIFF-${p.id}`,
      category: p.categoria.nome,
      brand: { '@type': 'Brand', name: p.banda },
      offers: {
        '@type': 'Offer',
        url,
        priceCurrency: 'BRL',
        price: p.precoFinal.toFixed(2),
        ...(p.promocaoFim ? { priceValidUntil: new Date(p.promocaoFim).toISOString().slice(0, 10) } : {}),
        availability: p.estoque > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
        itemCondition: 'https://schema.org/NewCondition'
      },
      ...(p.totalAvaliacoes ? {
        aggregateRating: { '@type': 'AggregateRating', ratingValue: p.mediaNotas.toFixed(1), reviewCount: p.totalAvaliacoes }
      } : {})
    };

    const meta = `
  <link rel="canonical" href="${html(url)}">
  <meta property="og:type" content="product">
  <meta property="og:site_name" content="Riff Store">
  <meta property="og:locale" content="pt_BR">
  <meta property="og:title" content="${html(p.nome)}">
  <meta property="og:description" content="${html(descricao)}">
  <meta property="og:url" content="${html(url)}">
  <meta property="og:image" content="${html(imagem)}">
  <meta property="og:image:alt" content="${html(p.nome)}">
  <meta property="product:price:amount" content="${p.precoFinal.toFixed(2)}">
  <meta property="product:price:currency" content="BRL">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${html(p.nome)}">
  <meta name="twitter:description" content="${html(descricao)}">
  <meta name="twitter:image" content="${html(imagem)}">
  <script type="application/ld+json">${jsonSeguro(dados)}</script>
</head>`;

    const pagina = modelo
      .replace(/<title>[^<]*<\/title>/, `<title>${html(titulo)}</title>`)
      .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${html(descricao)}">`)
      .replace('</head>', meta);
    res.type('html').send(pagina);
  } catch (err) {
    next(err);
  }
}

// Páginas públicas: recebem link canônico, Open Graph e Twitter Card com endereços absolutos.
// O título e a descrição vêm do próprio HTML; a imagem é a de cada página.
const PAGINAS_PUBLICAS = {
  index: 'img/fotos/show-palco-vermelho.jpg',
  produtos: 'img/fotos/camisetas-arara.jpg',
  campanha: 'img/fotos/show-luzes-vermelhas.jpg',
  sobre: 'img/fotos/loja-discos-2.jpg',
  contato: 'img/fotos/discos-prateleira.jpg',
  rastrear: 'img/fotos/cds-caixa.jpg',
  entrega: 'img/fotos/cds-caixa.jpg',
  trocas: 'img/fotos/camisetas-arara.jpg',
  privacidade: 'img/fotos/discos-prateleira.jpg',
  termos: 'img/fotos/discos-prateleira.jpg'
};
const modelos = new Map();

function paginaPublica(nome) {
  const arquivo = path.join(__dirname, '..', '..', 'public', `${nome}.html`);
  return async (req, res, next) => {
    try {
      // Em produção o HTML não muda e fica em memória; em desenvolvimento, é relido a cada acesso.
      let modelo = process.env.NODE_ENV === 'production' && modelos.get(nome);
      if (!modelo) { modelo = await fs.promises.readFile(arquivo, 'utf8'); modelos.set(nome, modelo); }
      const base = origem(req);
      // Título e descrição já estão escapados no HTML de origem.
      const titulo = (modelo.match(/<title>([^<]*)<\/title>/) || [])[1] || 'Riff Store';
      const descricao = (modelo.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
      // O endereço canônico ignora outros parâmetros; mantém só o slug da campanha e os filtros principais do catálogo.
      const consulta = new URLSearchParams();
      for (const chave of ['slug', 'categoria', 'bandas']) {
        if (typeof req.query[chave] === 'string' && req.query[chave]) consulta.set(chave, req.query[chave].slice(0, 160));
      }
      const url = `${base}/${nome === 'index' ? '' : `${nome}.html`}${consulta.toString() ? `?${consulta}` : ''}`;
      const imagem = `${base}/${PAGINAS_PUBLICAS[nome]}`;
      const meta = `
  <link rel="canonical" href="${html(url)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Riff Store">
  <meta property="og:locale" content="pt_BR">
  <meta property="og:title" content="${titulo}">
  <meta property="og:description" content="${descricao}">
  <meta property="og:url" content="${html(url)}">
  <meta property="og:image" content="${html(imagem)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${titulo}">
  <meta name="twitter:description" content="${descricao}">
  <meta name="twitter:image" content="${html(imagem)}">
</head>`;
      res.type('html').send(modelo.replace('</head>', meta));
    } catch (err) {
      next(err);
    }
  };
}

module.exports = { paginaProduto, paginaPublica, PAGINAS_PUBLICAS };
