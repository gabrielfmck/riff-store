/*
 * Regras de preço editáveis no painel (tabela configuracoes): frete grátis, desconto do Pix
 * e parcelamento. Ficam num módulo próprio porque o catálogo e o carrinho usam as mesmas regras.
 */
// Valores padrão das regras editáveis no painel (tabela configuracoes).
const REGRAS_PADRAO = {
  frete_gratis_minimo: 299,
  desconto_pix: 5,
  parcelas_max: 12,
  parcelas_sem_juros: 6,
  parcela_minima: 30,
  juros_mensal: 2.49,
  // Percentual do valor pago em produtos que volta como saldo (0 desliga o cashback).
  cashback_percentual: 5
};

// Arredonda para centavos (evita resíduos de ponto flutuante nas somas).
const centavos = v => Math.round(v * 100) / 100;

// Regras lidas do banco, guardadas por 30 segundos (o painel limpa o cache ao salvar).
let cacheRegras = { validoAte: 0, regras: null };
async function carregarRegras(db) {
  if (cacheRegras.regras && Date.now() < cacheRegras.validoAte) return cacheRegras.regras;
  const [linhas] = await db.query('SELECT chave, valor FROM configuracoes WHERE chave IN (?)', [Object.keys(REGRAS_PADRAO)]);
  const regras = { ...REGRAS_PADRAO };
  for (const { chave, valor } of linhas) {
    const n = Number(String(valor).replace(',', '.'));
    if (Number.isFinite(n) && n >= 0) regras[chave] = n;
  }
  cacheRegras = { validoAte: Date.now() + 30 * 1000, regras };
  return regras;
}
function limparCacheRegras() { cacheRegras.validoAte = 0; }

// Opções de parcelamento no cartão: sem juros até o limite; depois, juros compostos ao mês
// (tabela Price). Cada parcela precisa atingir o valor mínimo.
function calcularParcelas(total, regras) {
  const opcoes = [];
  const i = regras.juros_mensal / 100;
  for (let n = 1; n <= regras.parcelas_max; n++) {
    const comJuros = n > regras.parcelas_sem_juros && i > 0;
    const valor = comJuros ? total * i / (1 - Math.pow(1 + i, -n)) : total / n;
    if (n > 1 && valor < regras.parcela_minima) break;
    const parcela = centavos(valor);
    opcoes.push({ n, valor: parcela, total: comJuros ? centavos(parcela * n) : total, juros: comJuros });
  }
  return opcoes;
}

// Resumo usado nos cards e na página de produto: preço no Pix e maior parcela sem juros.
function resumoPagamento(preco, regras) {
  const semJuros = calcularParcelas(preco, regras).filter(p => !p.juros).pop();
  return {
    precoPix: centavos(preco * (1 - regras.desconto_pix / 100)),
    descontoPix: regras.desconto_pix,
    parcelamento: semJuros && semJuros.n > 1 ? { n: semJuros.n, valor: semJuros.valor } : null
  };
}

module.exports = { REGRAS_PADRAO, centavos, carregarRegras, limparCacheRegras, calcularParcelas, resumoPagamento };
