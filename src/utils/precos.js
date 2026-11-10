/*
 * Motor de preços da loja. Toda conta de dinheiro do carrinho, do checkout e do pedido
 * passa por calcularCarrinho(): preço vigente de cada item, cupom, frete por UF e prazo,
 * desconto do Pix e parcelas. O navegador recebe os valores prontos e apenas os exibe.
 *
 * Ordem dos descontos (definida no plano de melhorias):
 *   1. preço do item: o menor entre a promoção do produto e a campanha ativa (catalogo.js);
 *   2. kits e desconto progressivo (promocoes.js);
 *   3. cupom, sobre o que sobrou dos produtos (ou o frete, no cupom de frete grátis);
 *   4. Pix: percentual sobre os produtos já com os descontos, sem incluir o frete;
 *   5. saldo de cashback (cashback.js): abate parte dos produtos, quando o cliente pede.
 * O frete grátis considera o subtotal dos produtos antes de qualquer desconto.
 */
const { precoVigente, campanhasAtivas, carregarVariacoes, formatarLista, PRECO_VIGENTE_SQL } = require('./catalogo');
const { carregarPromocoes, aplicarPromocoes } = require('./promocoes');
const { verificarCupom, calcularDescontoCupom, ErroCupom } = require('./cupons');
const { carregarRegras, calcularParcelas, centavos } = require('./regras');
const { saldoDoCliente, calcularCashback, LIMITE_USO } = require('./cashback');

// Frete simulado por região: valor e prazo em dias úteis após a separação.
const REGIOES_FRETE = [
  { nome: 'Minas Gerais', ufs: ['MG'], valor: 14.90, prazo: [2, 4] },
  { nome: 'Sudeste', ufs: ['SP', 'RJ', 'ES'], valor: 19.90, prazo: [3, 6] },
  { nome: 'Sul e Centro-Oeste', ufs: ['PR', 'SC', 'RS', 'DF', 'GO', 'MT', 'MS'], valor: 24.90, prazo: [4, 8] },
  { nome: 'Nordeste', ufs: ['BA', 'SE', 'AL', 'PE', 'PB', 'RN', 'CE', 'PI', 'MA'], valor: 29.90, prazo: [6, 12] },
  { nome: 'Norte', ufs: ['AC', 'AM', 'AP', 'PA', 'RO', 'RR', 'TO'], valor: 34.90, prazo: [8, 15] }
];
const UFS = REGIOES_FRETE.flatMap(r => r.ufs);

// Faixas oficiais de CEP de cada estado (cinco primeiros dígitos). Permite descobrir a UF
// no próprio servidor, sem depender de um serviço externo.
const FAIXAS_CEP = [
  [1000, 19999, 'SP'], [20000, 28999, 'RJ'], [29000, 29999, 'ES'], [30000, 39999, 'MG'],
  [40000, 48999, 'BA'], [49000, 49999, 'SE'], [50000, 56999, 'PE'], [57000, 57999, 'AL'],
  [58000, 58999, 'PB'], [59000, 59999, 'RN'], [60000, 63999, 'CE'], [64000, 64999, 'PI'],
  [65000, 65999, 'MA'], [66000, 68899, 'PA'], [68900, 68999, 'AP'], [69000, 69299, 'AM'],
  [69300, 69399, 'RR'], [69400, 69899, 'AM'], [69900, 69999, 'AC'], [70000, 72799, 'DF'],
  [72800, 72999, 'GO'], [73000, 73699, 'DF'], [73700, 76799, 'GO'], [76800, 76999, 'RO'],
  [77000, 77999, 'TO'], [78000, 78899, 'MT'], [79000, 79999, 'MS'], [80000, 87999, 'PR'],
  [88000, 89999, 'SC'], [90000, 99999, 'RS']
];

class ErroCarrinho extends Error {
  constructor(mensagem, status = 400, campos) {
    super(mensagem);
    this.status = status;
    this.campos = campos;
  }
}

function ufDoCep(cep) {
  const digitos = String(cep || '').replace(/\D/g, '');
  if (digitos.length !== 8) return null;
  const prefixo = Number(digitos.slice(0, 5));
  const faixa = FAIXAS_CEP.find(([de, ate]) => prefixo >= de && prefixo <= ate);
  return faixa ? faixa[2] : null;
}

// Soma dias úteis (segunda a sexta) a uma data.
function somarDiasUteis(inicio, dias) {
  const d = new Date(inicio);
  let restantes = dias;
  while (restantes > 0) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() !== 0 && d.getDay() !== 6) restantes--;
  }
  return d;
}

// Frete e previsão de entrega para a UF. subtotal: produtos antes dos descontos.
function calcularFrete(uf, subtotal, regras) {
  const regiao = REGIOES_FRETE.find(r => r.ufs.includes(uf));
  if (!regiao) return null;
  const gratis = subtotal >= regras.frete_gratis_minimo;
  const hoje = new Date();
  return {
    uf,
    regiao: regiao.nome,
    valorNormal: regiao.valor,
    valor: gratis ? 0 : regiao.valor,
    gratis,
    prazo: { min: regiao.prazo[0], max: regiao.prazo[1] },
    previsao: { de: somarDiasUteis(hoje, regiao.prazo[0]), ate: somarDiasUteis(hoje, regiao.prazo[1]) }
  };
}

/*
 * Calcula o carrinho com os dados atuais do banco.
 * entrada: { itens: [{ id, quantidade, tamanho }], cupom, cep ou uf, pagamento, parcelas, usarCashback,
 *            usuario: { id, email } ou null, email (do checkout ou da newsletter) }
 * opcoes.estrito: usado no pedido. Qualquer item indisponível gera ErroCarrinho, e as linhas
 *   são travadas (FOR UPDATE) na conexão da transação. Sem ele (carrinho), os itens são
 *   ajustados ao estoque e os problemas voltam em "avisos".
 */
async function calcularCarrinho(db, entrada, opcoes = {}) {
  const estrito = !!opcoes.estrito;
  const travar = estrito ? ' FOR UPDATE' : '';
  const regras = await carregarRegras(db);
  const campanhas = await campanhasAtivas(db);
  const avisos = [];

  // Agrupa itens repetidos (mesmo produto e tamanho) e descarta quantidades inválidas.
  const agrupados = new Map();
  for (const it of (Array.isArray(entrada.itens) ? entrada.itens.slice(0, 50) : [])) {
    const id = parseInt(it.id, 10);
    const quantidade = parseInt(it.quantidade, 10);
    const tamanho = it.tamanho ? String(it.tamanho).trim().slice(0, 4).toUpperCase() : null;
    if (!(id > 0) || !(quantidade > 0 && quantidade <= 20)) {
      if (estrito) throw new ErroCarrinho('Há itens inválidos no carrinho.');
      continue;
    }
    const chave = `${id}|${tamanho || ''}`;
    const atual = agrupados.get(chave);
    agrupados.set(chave, { id, tamanho, quantidade: (atual ? atual.quantidade : 0) + quantidade });
  }
  if (!agrupados.size) {
    if (estrito) throw new ErroCarrinho('Seu carrinho está vazio.');
  }

  const ids = [...new Set([...agrupados.values()].map(i => i.id))];
  const [produtos] = ids.length
    ? await db.query(`SELECT * FROM produtos WHERE id IN (?) AND ativo = 1${travar}`, [ids])
    : [[]];
  const porId = new Map(produtos.map(p => [p.id, p]));
  // Tamanhos travados depois dos produtos, na mesma ordem usada pelo painel.
  const comTamanhos = produtos.filter(p => p.tem_tamanhos).map(p => p.id);
  let variacoes = new Map();
  if (comTamanhos.length) {
    if (estrito) {
      const [linhas] = await db.query('SELECT * FROM produto_variacoes WHERE produto_id IN (?) FOR UPDATE', [comTamanhos]);
      for (const v of linhas) {
        if (!variacoes.has(v.produto_id)) variacoes.set(v.produto_id, []);
        variacoes.get(v.produto_id).push(v);
      }
    } else {
      variacoes = await carregarVariacoes(db, comTamanhos);
    }
  }

  const itens = [];
  const usadoPorProduto = new Map();
  for (const it of agrupados.values()) {
    const p = porId.get(it.id);
    if (!p) {
      if (estrito) throw new ErroCarrinho('Um dos produtos do carrinho não está mais disponível.', 409);
      avisos.push({ chave: `${it.id}|${it.tamanho || ''}`, tipo: 'removido', mensagem: 'Um produto saiu do catálogo e foi removido do carrinho.' });
      continue;
    }
    const variacao = p.tem_tamanhos ? (variacoes.get(p.id) || []).find(v => v.tamanho === it.tamanho) : null;
    if (p.tem_tamanhos && !variacao) {
      if (estrito) throw new ErroCarrinho(`Escolha o tamanho de "${p.nome}".`);
      avisos.push({ chave: `${p.id}|${it.tamanho || ''}`, tipo: 'removido', mensagem: `Escolha o tamanho de "${p.nome}" na página do produto.` });
      continue;
    }
    // Estoque do tamanho (vestuário) ou o que sobra do total depois das outras linhas do mesmo produto.
    const estoque = variacao ? variacao.estoque : p.estoque - (usadoPorProduto.get(p.id) || 0);
    const rotulo = `"${p.nome}"${variacao ? ` no tamanho ${variacao.tamanho}` : ''}`;
    let quantidade = it.quantidade;
    if (estoque < quantidade) {
      if (estrito) {
        throw new ErroCarrinho(estoque <= 0
          ? `${rotulo} esgotou. Remova-o do carrinho para continuar.`
          : `Só temos ${estoque} unidade(s) de ${rotulo} em estoque.`, 409);
      }
      if (estoque <= 0) {
        avisos.push({ chave: `${p.id}|${it.tamanho || ''}`, tipo: 'removido', mensagem: `${rotulo} esgotou e foi removido do carrinho.` });
        continue;
      }
      avisos.push({ chave: `${p.id}|${it.tamanho || ''}`, tipo: 'quantidade', mensagem: `Só temos ${estoque} unidade(s) de ${rotulo}; a quantidade foi ajustada.` });
      quantidade = estoque;
    }
    usadoPorProduto.set(p.id, (usadoPorProduto.get(p.id) || 0) + quantidade);
    const vigente = precoVigente(p, campanhas);
    const preco = vigente.precoFinal;
    itens.push({
      chave: `${p.id}|${variacao ? variacao.tamanho : ''}`,
      id: p.id, slug: p.slug, nome: p.nome, banda: p.banda, imagem: p.imagem, categoriaId: p.categoria_id,
      tamanho: variacao ? variacao.tamanho : null, variacaoId: variacao ? variacao.id : null,
      preco, quantidade, total: centavos(preco * quantidade), estoque,
      precoOriginal: preco < Number(p.preco) ? Number(p.preco) : null,
      campanha: vigente.origem === 'campanha' ? vigente.campanha.nome : null
    });
  }

  const subtotal = centavos(itens.reduce((s, i) => s + i.total, 0));
  const quantidadeTotal = itens.reduce((s, i) => s + i.quantidade, 0);

  // Kits e desconto progressivo, sobre o preço vigente de cada item.
  const promocoes = aplicarPromocoes(itens, await carregarPromocoes(db));
  const descontoPromocoes = centavos(promocoes.descontoKits + promocoes.descontoProgressivo);

  // Frete pela UF informada ou descoberta pelo CEP.
  const uf = entrada.uf && UFS.includes(String(entrada.uf).toUpperCase()) ? String(entrada.uf).toUpperCase() : ufDoCep(entrada.cep);
  const frete = uf && itens.length ? calcularFrete(uf, subtotal, regras) : null;

  // Cupom: conferido de novo a cada cálculo; no pedido, a linha do cupom é travada.
  let cupom = null;
  let cupomErro = null;
  let descontoCupom = 0;
  if (entrada.cupom && itens.length) {
    try {
      const c = await verificarCupom(db, entrada.cupom, {
        emails: [entrada.email, entrada.usuario && entrada.usuario.email],
        usuarioId: entrada.usuario ? entrada.usuario.id : null,
        subtotal,
        itens,
        travar: estrito
      });
      descontoCupom = calcularDescontoCupom(c, itens);
      cupom = { id: c.id, codigo: c.codigo, tipo: c.tipo, descricao: c.descricao, desconto: descontoCupom };
    } catch (err) {
      if (!(err instanceof ErroCupom)) throw err;
      if (estrito) throw new ErroCarrinho(err.message, 400, { cupom: err.message });
      cupomErro = err.message;
    }
  }
  // Cupom de frete grátis zera o frete (quando há UF para calcular).
  if (cupom && cupom.tipo === 'frete_gratis' && frete && !frete.gratis) {
    // A economia do cupom de frete fica em cupom.desconto (registro de uso), não no desconto dos produtos.
    cupom.desconto = frete.valor;
    frete.valor = 0;
    frete.gratis = true;
    frete.porCupom = true;
  }
  // Cupom de frete grátis num pedido que já tem frete grátis não traz benefício:
  // continua aplicado no carrinho, mas não é gravado no pedido nem conta como uso.
  if (cupom && cupom.tipo === 'frete_gratis' && frete && !frete.porCupom) {
    cupom.semEfeito = true;
    cupom.descricao = 'Frete grátis (o frete deste pedido já é grátis, então o cupom não foi necessário)';
  }

  const produtosComDesconto = centavos(subtotal - descontoPromocoes - descontoCupom);
  const valorFrete = frete ? frete.valor : 0;
  const descontoPixValor = centavos(produtosComDesconto * regras.desconto_pix / 100);
  const pagamento = ['pix', 'cartao', 'boleto'].includes(entrada.pagamento) ? entrada.pagamento : null;
  const descontoPagamento = pagamento === 'pix' ? descontoPixValor : 0;
  // Cashback: saldo do cliente logado, quanto ele usa neste pedido e quanto ganha de volta.
  const saldoCashback = entrada.usuario && itens.length ? await saldoDoCliente(db, entrada.usuario.id) : 0;
  const usarCashback = entrada.usarCashback === true;
  const cashback = calcularCashback(centavos(produtosComDesconto - descontoPagamento), saldoCashback, usarCashback, regras.cashback_percentual);
  cashback.limiteUso = LIMITE_USO;
  const totalSemJuros = centavos(produtosComDesconto - descontoPagamento + valorFrete - cashback.usado);

  // Parcelas valem para o cartão: o total com juros depende da opção escolhida.
  const baseParcelas = centavos(produtosComDesconto + valorFrete - cashback.usado);
  const opcoesParcelas = calcularParcelas(baseParcelas, regras);
  let parcelasEscolhidas = 1;
  let juros = 0;
  if (pagamento === 'cartao') {
    const n = parseInt(entrada.parcelas, 10) || 1;
    const opcao = opcoesParcelas.find(o => o.n === n);
    if (!opcao) {
      if (estrito) throw new ErroCarrinho('Número de parcelas indisponível para este valor.', 400, { parcelas: 'Escolha uma das opções de parcelamento.' });
    } else {
      parcelasEscolhidas = opcao.n;
      juros = centavos(opcao.total - baseParcelas);
    }
  }

  const falta = centavos(Math.max(0, regras.frete_gratis_minimo - subtotal));
  return {
    itens,
    avisos,
    quantidade: quantidadeTotal,
    subtotal,
    cupom,
    cupomErro,
    // Desconto do cupom nos produtos (o cupom de frete grátis aparece no frete, não aqui).
    descontoCupom,
    kits: promocoes.kits,
    descontoKits: promocoes.descontoKits,
    progressivo: promocoes.progressivo,
    descontoProgressivo: promocoes.descontoProgressivo,
    descontoPromocoes,
    dicaProgressivo: promocoes.dica,
    frete,
    freteGratis: {
      minimo: regras.frete_gratis_minimo,
      falta,
      percentual: Math.min(100, Math.round((subtotal / regras.frete_gratis_minimo) * 100))
    },
    pix: {
      percentual: regras.desconto_pix,
      desconto: descontoPixValor,
      // Total no Pix já com o saldo de cashback, se o cliente pediu para usá-lo.
      total: centavos(produtosComDesconto - descontoPixValor + valorFrete -
        calcularCashback(centavos(produtosComDesconto - descontoPixValor), saldoCashback, usarCashback, 0).usado)
    },
    cashback,
    pagamento,
    descontoPagamento,
    parcelas: opcoesParcelas,
    parcelasEscolhidas,
    juros,
    total: centavos(totalSemJuros + juros),
    precisaUf: !frete
  };
}

// Até quatro produtos em estoque, com preço próximo do que falta para o frete grátis.
async function sugestoesFreteGratis(db, falta, excluir) {
  if (!(falta > 0)) return [];
  const PRECO = `(${PRECO_VIGENTE_SQL})`;
  const [linhas] = await db.query(
    `SELECT p.*, c.nome AS categoria_nome, c.slug AS categoria_slug
       FROM produtos p JOIN categorias c ON c.id = p.categoria_id
      WHERE p.ativo = 1 AND p.estoque > 0 ${excluir.length ? 'AND p.id NOT IN (?)' : ''}
      ORDER BY (${PRECO} >= ?) DESC, ABS(${PRECO} - ?) ASC
      LIMIT 4`,
    excluir.length ? [excluir, falta, falta] : [falta, falta]
  );
  return formatarLista(db, linhas);
}

module.exports = { REGIOES_FRETE, UFS, ErroCarrinho, ufDoCep, calcularFrete, calcularCarrinho, sugestoesFreteGratis };
