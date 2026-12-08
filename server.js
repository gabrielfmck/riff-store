/*
 * Entrada da aplicação Node.js. A ordem dos middlewares define o fluxo:
 * JSON e sessão → rotas da API → arquivos públicos → tratamento de erros.
 * O servidor só aceita requisições depois de conectar e atualizar o MySQL.
 */
/*
 * Riff Store: Merch & Vinis de Rock
 * Servidor Express: entrega as páginas (pasta public) e a API REST (/api).
 */
require('dotenv').config({ quiet: true });
const path = require('path');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const compression = require('compression');
const db = require('./src/banco/conexao');
const databaseErrorMessage = require('./src/banco/erros');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

const SEGREDO_PADRAO = ['', 'troque-este-segredo'];
if (SEGREDO_PADRAO.includes(process.env.SESSION_SECRET || '')) {
  console.warn('Aviso: SESSION_SECRET não foi definido no .env. Usando um segredo de desenvolvimento; gere um novo antes de publicar.');
}

app.disable('x-powered-by');

// Cabeçalhos de segurança. A CSP só libera o que o site usa: arquivos próprios,
// a consulta de CEP (ViaCEP) e o player do YouTube sem cookies.
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      scriptSrcAttr: ["'none'"],
      // Atributos style="" do HTML e estilos aplicados pelo Bootstrap/jQuery
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      fontSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", 'https://viacep.com.br'],
      frameSrc: ['https://www.youtube-nocookie.com'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'self'"],
      // O projeto roda em http://localhost; forçar https quebraria os arquivos locais.
      upgradeInsecureRequests: null
    }
  },
  // O player do YouTube exige saber a origem da página que o incorporou.
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));

// Compacta as respostas de texto (HTML, CSS, JavaScript e JSON) para quem aceita gzip ou Brotli.
// Imagens e fontes já são formatos compactados e passam sem alteração.
app.use(compression());

// Converte o corpo JSON em req.body e limita o tamanho aceito da requisição.
app.use(express.json({ limit: '100kb' }));

// Sessão guardada no servidor; o navegador recebe só um cookie assinado e HttpOnly
app.use(session({
  name: 'riff.sid',
  secret: process.env.SESSION_SECRET || 'riff-store-dev',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 8 }
}));

// API --------------------------------------------------------------
// Os prefixos abaixo completam os caminhos definidos em cada Router.
// Por exemplo, /login em autenticacao.js passa a ser /api/auth/login.
app.use('/api/auth', require('./src/rotas/autenticacao'));
app.use('/api/pedidos', require('./src/rotas/pedidos'));
app.use('/api/enderecos', require('./src/rotas/enderecos'));
app.use('/api/favoritos', require('./src/rotas/favoritos'));
app.use('/api/cashback', require('./src/rotas/cashback'));
app.use('/api/admin', require('./src/rotas/admin'));
app.use('/api', require('./src/rotas/produtos'));
app.use('/api', require('./src/rotas/carrinho'));
app.use('/api', require('./src/rotas/site'));

app.use('/api', (req, res) => res.status(404).json({ erro: 'Rota não encontrada.' }));

// Páginas -----------------------------------------------------------
// A API é registrada primeiro para que um endereço /api desconhecido receba JSON, e não uma página HTML.
// Caminhos sem /api são atendidos pelos HTML, CSS, JavaScript e imagens de public/.
// A página de produto recebe título, descrição, Open Graph e JSON-LD gerados no servidor,
// porque robôs de busca e de redes sociais não executam o JavaScript da página.
const paginas = require('./src/rotas/paginas');
app.get(['/produto.html', '/produto'], paginas.paginaProduto);
for (const nome of Object.keys(paginas.PAGINAS_PUBLICAS)) {
  app.get(nome === 'index' ? ['/', '/index.html', '/index'] : [`/${nome}.html`, `/${nome}`], paginas.paginaPublica(nome));
}
app.use(require('./src/middlewares/webp')(path.join(__dirname, 'public')));
// Cache do navegador conforme a frequência com que cada tipo de arquivo muda:
// bibliotecas e fontes de vendor/ só mudam ao trocar de versão; imagens raramente;
// páginas, estilos e scripts da loja são conferidos a cada visita (o ETag evita baixar de novo).
const UM_DIA = 24 * 60 * 60;
app.use(express.static(path.join(__dirname, 'public'), {
  extensions: ['html'],
  setHeaders(res, arquivo) {
    const relativo = path.relative(path.join(__dirname, 'public'), arquivo).split(path.sep).join('/');
    if (relativo.startsWith('vendor/')) res.setHeader('Cache-Control', `public, max-age=${30 * UM_DIA}`);
    else if (relativo.startsWith('img/')) res.setHeader('Cache-Control', `public, max-age=${UM_DIA}`);
    else res.setHeader('Cache-Control', 'no-cache');
  }
}));
app.use((req, res) => res.status(404).sendFile(path.join(__dirname, 'public', '404.html')));

// Tratamento de erros: orienta sobre o banco ou devolve uma mensagem genérica.
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ erro: 'Dados inválidos.' });
  // Corpo maior que o limite (ex.: foto acima de 3 MB no envio de imagem do painel).
  if (err.type === 'entity.too.large') return res.status(413).json({ erro: 'Arquivo grande demais. Envie uma imagem de até 3 MB.' });
  const databaseError = databaseErrorMessage(err);
  console.error(databaseError || err);
  if (res.headersSent) return next(err);
  if (databaseError) return res.status(503).json({ erro: databaseError });
  res.status(500).json({ erro: 'Ocorreu um erro no servidor. Tente novamente.' });
});

// async/await mantém a inicialização em ordem: banco pronto antes de abrir a porta HTTP.
async function start() {
  try {
    // Só disponibiliza a API depois de conectar e atualizar o banco existente.
    await db.query('SELECT 1');
    await require('./src/banco/atualizar')();
    app.listen(PORT, () => {
      console.log(`Riff Store rodando em http://localhost:${PORT}`);
    });
    // A cada minuto, cancela Pix e boletos vencidos e devolve os itens ao estoque.
    const { expirarPagamentos } = require('./src/utils/pagamentos');
    setInterval(() => expirarPagamentos(db).catch(err => console.error('Expiração de pagamentos:', err.message)), 60 * 1000).unref();
  } catch (err) {
    console.error('Não foi possível iniciar a Riff Store:', databaseErrorMessage(err) || err.message || err.code || err);
    await db.end();
    process.exitCode = 1;
  }
}

start();
