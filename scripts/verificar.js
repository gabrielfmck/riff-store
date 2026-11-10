/*
 * Verificação rápida da loja em funcionamento: chama as rotas principais da API
 * e confere as respostas. Não altera dados, exceto o login e o logout das contas de teste.
 * Uso: com o servidor rodando (npm run dev), execute em outro terminal: npm run verificar
 */
require('dotenv').config({ quiet: true });

const BASE = process.env.VERIFICAR_URL || `http://localhost:${Number(process.env.PORT) || 3000}`;
let falhas = 0;

// Faz uma requisição e devolve status, cabeçalhos e o corpo (JSON quando houver).
async function chamar(metodo, caminho, corpo, cookie) {
  const resposta = await fetch(BASE + caminho, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: corpo ? JSON.stringify(corpo) : undefined
  });
  const texto = await resposta.text();
  let json = null;
  try { json = JSON.parse(texto); } catch (e) { /* páginas HTML */ }
  return { status: resposta.status, headers: resposta.headers, json, texto };
}

function conferir(descricao, ok, detalhe = '') {
  console.log(`${ok ? '  ok  ' : ' FALHA'}  ${descricao}${!ok && detalhe ? ` (${detalhe})` : ''}`);
  if (!ok) falhas++;
}

// Entra com uma conta de teste e devolve o cookie da sessão.
async function entrar(email, senha) {
  const r = await chamar('POST', '/api/auth/login', { email, senha });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return { r, cookie };
}

async function main() {
  console.log(`Verificando ${BASE}\n`);

  const home = await chamar('GET', '/');
  conferir('Página inicial responde', home.status === 200 && home.texto.includes('<html'));
  conferir('Cabeçalho de segurança (CSP) presente', !!home.headers.get('content-security-policy'));
  conferir('robots.txt publicado', (await chamar('GET', '/robots.txt')).status === 200);
  conferir('Página inexistente devolve 404', (await chamar('GET', '/nao-existe')).status === 404);

  const cats = await chamar('GET', '/api/categorias');
  conferir('Categorias', cats.status === 200 && Array.isArray(cats.json) && cats.json.length > 0);
  conferir('Bandas', (await chamar('GET', '/api/bandas')).status === 200);

  const lista = await chamar('GET', '/api/produtos?limite=4');
  conferir('Catálogo paginado', lista.status === 200 && lista.json.produtos.length === 4 && lista.json.total > 0);
  const filtro = await chamar('GET', '/api/produtos?categoria=vinil&ordem=menor');
  conferir('Filtro por categoria e ordenação', filtro.status === 200 &&
    filtro.json.produtos.every(p => p.categoria.slug === 'vinil'));
  conferir('Destaques', (await chamar('GET', '/api/produtos/destaques')).status === 200);
  conferir('Ofertas', (await chamar('GET', '/api/produtos/ofertas')).status === 200);

  const slug = lista.json.produtos[0].slug;
  const detalhe = await chamar('GET', `/api/produtos/${encodeURIComponent(slug)}`);
  conferir('Detalhes do produto', detalhe.status === 200 && detalhe.json.produto.slug === slug);
  conferir('Produto inexistente devolve 404', (await chamar('GET', '/api/produtos/nao-existe')).status === 404);
  const pagina = await chamar('GET', `/produto.html?slug=${encodeURIComponent(slug)}`);
  conferir('Página de produto com Open Graph e JSON-LD', pagina.texto.includes('og:title') && pagina.texto.includes('application/ld+json'));
  const inicio = await chamar('GET', '/');
  conferir('Página inicial com link canônico e Open Graph', inicio.texto.includes('rel="canonical"') && inicio.texto.includes('og:image'));
  conferir('Carrinho fora dos buscadores', (await chamar('GET', '/carrinho.html')).texto.includes('content="noindex"'));
  const foto = await fetch(`${BASE}/img/fotos/show-holofote.jpg`, { headers: { Accept: 'image/webp,*/*' } });
  await foto.arrayBuffer();
  const estilos = await fetch(`${BASE}/css/style.css`, { headers: { 'Accept-Encoding': 'gzip' } });
  conferir('CSS compactado (gzip)', estilos.headers.get('content-encoding') === 'gzip');
  const biblioteca = await fetch(`${BASE}/vendor/jquery/jquery.min.js`);
  conferir('Bibliotecas de vendor/ com cache longo', /max-age=2592000/.test(biblioteca.headers.get('cache-control') || ''));
  conferir('Fotos entregues em WebP quando o navegador aceita', foto.status === 200 && foto.headers.get('content-type') === 'image/webp');

  conferir('Configurações da loja', (await chamar('GET', '/api/configuracoes')).status === 200);
  const anuncios = await chamar('GET', '/api/anuncios');
  conferir('Anúncios da barra do topo', anuncios.status === 200 && Array.isArray(anuncios.json));
  conferir('Banners da página inicial', Array.isArray((await chamar('GET', '/api/banners')).json));
  conferir('Depoimentos reais', (await chamar('GET', '/api/avaliacoes/destaques')).status === 200);
  conferir('Kits da página inicial', Array.isArray((await chamar('GET', '/api/kits')).json));
  const sugestoes = await chamar('GET', '/api/busca/sugestoes?q=nirvana');
  conferir('Sugestões da busca', sugestoes.status === 200 && sugestoes.json.produtos.length > 0);
  const cupom = await chamar('POST', '/api/cupons/validar', { codigo: 'INVALIDO' });
  conferir('Cupom inválido é recusado', cupom.status === 400 && !!cupom.json.erro);

  conferir('Pedidos exigem login', (await chamar('GET', '/api/pedidos')).status === 401);
  const rastreio = await chamar('POST', '/api/pedidos/rastrear', { numero: '1', email: 'nao-e-desse@pedido.com' });
  conferir('Rastreio não revela pedido com e-mail errado', rastreio.status === 404);
  for (const pagina of ['trocas.html', 'privacidade.html', 'termos.html', 'entrega.html', 'rastrear.html']) {
    conferir(`Página ${pagina}`, (await chamar('GET', `/${pagina}`)).status === 200);
  }
  conferir('Painel exige login', (await chamar('GET', '/api/admin/resumo')).status === 401);
  conferir('Endereços exigem login', (await chamar('GET', '/api/enderecos')).status === 401);
  conferir('Carrinho salvo exige login', (await chamar('PUT', '/api/carrinho', { itens: [] })).status === 401);
  conferir('Favoritos exigem login', (await chamar('GET', '/api/favoritos')).status === 401);

  const cliente = await entrar('cliente@riffstore.com', 'cliente123');
  conferir('Login do cliente', cliente.r.status === 200 && !!cliente.cookie, cliente.r.json && cliente.r.json.erro);
  if (cliente.cookie) {
    const pedidos = await chamar('GET', '/api/pedidos', null, cliente.cookie);
    conferir('Histórico de pedidos do cliente', pedidos.status === 200 && Array.isArray(pedidos.json));
    conferir('Cliente não acessa o painel', (await chamar('GET', '/api/admin/resumo', null, cliente.cookie)).status === 403);
    conferir('Endereços do cliente', (await chamar('GET', '/api/enderecos', null, cliente.cookie)).status === 200);
    conferir('Favoritos do cliente', Array.isArray((await chamar('GET', '/api/favoritos', null, cliente.cookie)).json));
    conferir('Pedido de outra conta não aparece', (await chamar('GET', '/api/pedidos/999999', null, cliente.cookie)).status === 404);
    await chamar('POST', '/api/auth/logout', null, cliente.cookie);
  }

  const admin = await entrar('admin@riffstore.com', 'admin123');
  conferir('Login do administrador', admin.r.status === 200 && !!admin.cookie, admin.r.json && admin.r.json.erro);
  if (admin.cookie) {
    for (const rota of ['resumo', 'produtos', 'cupons', 'campanhas', 'regras-progressivas', 'kits', 'banners', 'anuncios', 'avise-me', 'pedidos', 'usuarios', 'avaliacoes', 'mensagens', 'relatorios', 'estoque-baixo', 'imagens']) {
      conferir(`Painel: ${rota}`, (await chamar('GET', `/api/admin/${rota}`, null, admin.cookie)).status === 200);
    }
    const relatorio = await chamar('GET', '/api/admin/relatorios?de=2026-01-01&ate=2026-12-31', null, admin.cookie);
    conferir('Relatório agrupa períodos longos por mês', relatorio.json && relatorio.json.periodo.agrupamento === 'mes' && relatorio.json.vendas.length === 12);
    conferir('Relatório recusa período invertido', (await chamar('GET', '/api/admin/relatorios?de=2026-02-01&ate=2026-01-01', null, admin.cookie)).status === 400);
    // O BOM é conferido nos bytes: ao decodificar o texto, o fetch o remove.
    const csv = await fetch(`${BASE}/api/admin/relatorios/csv?tipo=pedidos`, { headers: { Cookie: admin.cookie } });
    const bytes = new Uint8Array(await csv.arrayBuffer());
    conferir('Exportação CSV com BOM, ";" e download',
      csv.status === 200 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF &&
      new TextDecoder().decode(bytes).startsWith('Pedido;') && /attachment; filename="riff-store-pedidos-/.test(csv.headers.get('content-disposition') || ''));
    conferir('Exportação CSV recusa tipo desconhecido', (await chamar('GET', '/api/admin/relatorios/csv?tipo=senhas', null, admin.cookie)).status === 400);
    const imagens = await chamar('GET', '/api/admin/imagens', null, admin.cookie);
    conferir('Imagens do painel só de public/img', Array.isArray(imagens.json) && imagens.json.length > 0 && imagens.json.every(i => /^img\/[\w/.-]+\.(jpe?g|png|webp|svg)$/i.test(i.caminho)));
    await chamar('POST', '/api/auth/logout', null, admin.cookie);
  }

  console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nTudo certo.');
  process.exitCode = falhas ? 1 : 0;
}

main().catch(err => {
  console.error(`Não foi possível verificar a loja em ${BASE}. O servidor está rodando (npm run dev)?`);
  console.error(err.cause ? err.cause.code || err.cause.message : err.message);
  process.exitCode = 1;
});
