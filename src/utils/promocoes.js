/*
 * Promoções do carrinho calculadas no servidor, depois do preço vigente de cada item:
 *
 * 1. Kits: quando o carrinho tem todos os produtos de um kit, o conjunto sai pelo preço do kit.
 *    O desconto é a diferença entre a soma dos preços vigentes e o preço do kit, aplicada uma vez
 *    para cada conjunto completo. As unidades usadas num kit não entram no desconto progressivo.
 * 2. Desconto progressivo: regras por categoria (ou para todos os produtos) do tipo
 *    "a partir de N unidades, X%". Para cada categoria vale a maior faixa alcançada; um item
 *    alcançado por duas regras (da categoria e geral) recebe só a maior delas.
 *
 * Os descontos são distribuídos entre os itens (campo "liquido"), para o cupom de categoria
 * usar o valor que sobrou de cada item.
 */
const centavos = v => Math.round(v * 100) / 100;

// Kits e regras ativos, guardados por 30 segundos (o painel limpa o cache ao salvar).
let cache = { validoAte: 0, kits: [], regras: [] };
async function carregarPromocoes(db) {
  if (Date.now() < cache.validoAte) return cache;
  const [kits] = await db.query('SELECT id, nome, slug, preco FROM kits WHERE ativo = 1');
  const [itens] = kits.length
    ? await db.query('SELECT kit_id, produto_id, quantidade FROM kit_itens WHERE kit_id IN (?)', [kits.map(k => k.id)])
    : [[]];
  const [regras] = await db.query(
    `SELECT r.id, r.nome, r.categoria_id, r.quantidade_minima, r.percentual, c.nome AS categoria_nome
       FROM regras_progressivas r LEFT JOIN categorias c ON c.id = r.categoria_id
      WHERE r.ativo = 1 ORDER BY r.quantidade_minima`
  );
  cache = {
    validoAte: Date.now() + 30 * 1000,
    kits: kits.map(k => ({ ...k, preco: Number(k.preco), itens: itens.filter(i => i.kit_id === k.id) })).filter(k => k.itens.length),
    regras: regras.map(r => ({ ...r, percentual: Number(r.percentual) }))
  };
  return cache;
}
function limparCachePromocoes() { cache.validoAte = 0; }

// Reparte um valor entre partes proporcionais aos pesos; o arredondamento fica na última parte.
function repartir(valor, pesos) {
  const soma = pesos.reduce((s, p) => s + p, 0);
  if (!soma) return pesos.map(() => 0);
  let restante = valor;
  return pesos.map((p, i) => {
    if (i === pesos.length - 1) return centavos(restante);
    const parte = centavos(valor * p / soma);
    restante -= parte;
    return parte;
  });
}

/*
 * Aplica kits e desconto progressivo aos itens (cada item: id, categoriaId, preco, quantidade, total).
 * Acrescenta a cada item: emKit, descontoKit, descontoProgressivo e liquido.
 * Devolve { kits, descontoKits, progressivo, descontoProgressivo, dica }.
 */
function aplicarPromocoes(itens, promocoes) {
  for (const i of itens) Object.assign(i, { emKit: 0, descontoKit: 0, descontoProgressivo: 0 });
  const precoDe = new Map(itens.map(i => [i.id, i.preco]));
  const qtdDe = new Map();
  for (const i of itens) qtdDe.set(i.id, (qtdDe.get(i.id) || 0) + i.quantidade);

  // ---------------------------------------------------------------- Kits
  // Kits com maior economia por conjunto são aplicados primeiro.
  const candidatos = promocoes.kits
    .filter(k => k.itens.every(ki => precoDe.has(ki.produto_id)))
    .map(k => {
      const valor = centavos(k.itens.reduce((s, ki) => s + precoDe.get(ki.produto_id) * ki.quantidade, 0));
      return { ...k, valor, economia: centavos(valor - k.preco) };
    })
    .filter(k => k.economia > 0)
    .sort((a, b) => b.economia - a.economia);
  const usados = new Map();
  const kits = [];
  for (const k of candidatos) {
    const vezes = Math.min(...k.itens.map(ki => Math.floor((qtdDe.get(ki.produto_id) - (usados.get(ki.produto_id) || 0)) / ki.quantidade)));
    if (vezes < 1) continue;
    const desconto = centavos(k.economia * vezes);
    kits.push({ id: k.id, nome: k.nome, slug: k.slug, vezes, preco: k.preco, valor: k.valor, desconto });
    // O desconto do kit é repartido entre os produtos conforme o valor de cada um no conjunto.
    const partes = repartir(desconto, k.itens.map(ki => precoDe.get(ki.produto_id) * ki.quantidade));
    k.itens.forEach((ki, n) => {
      let unidades = ki.quantidade * vezes;
      usados.set(ki.produto_id, (usados.get(ki.produto_id) || 0) + unidades);
      // As unidades do kit saem das linhas desse produto (tamanhos diferentes contam juntos).
      const linhas = itens.filter(i => i.id === ki.produto_id);
      const consumo = linhas.map(l => {
        const livre = l.quantidade - l.emKit;
        const usa = Math.min(livre, unidades);
        unidades -= usa;
        l.emKit += usa;
        return usa;
      });
      repartir(partes[n], consumo).forEach((v, idx) => { linhas[idx].descontoKit = centavos(linhas[idx].descontoKit + v); });
    });
  }
  const descontoKits = centavos(kits.reduce((s, k) => s + k.desconto, 0));

  // ---------------------------------------------------------------- Progressivo
  // Unidades fora de kits, por grupo: cada categoria e o grupo "todos".
  const unidadesDe = grupo => itens.filter(i => grupo === 'todos' || i.categoriaId === grupo).reduce((s, i) => s + i.quantidade - i.emKit, 0);
  const grupos = [...new Set(promocoes.regras.map(r => r.categoria_id || 'todos'))];
  const faixa = {};
  let dica = null;
  for (const g of grupos) {
    const regras = promocoes.regras.filter(r => (r.categoria_id || 'todos') === g);
    const unidades = unidadesDe(g);
    faixa[g] = regras.filter(r => unidades >= r.quantidade_minima).sort((a, b) => b.percentual - a.percentual)[0] || null;
    // Dica da próxima faixa, só quando já há algum item do grupo no carrinho.
    const proxima = regras.find(r => r.quantidade_minima > unidades && (!faixa[g] || r.percentual > faixa[g].percentual));
    if (!dica && proxima && unidades > 0) {
      const falta = proxima.quantidade_minima - unidades;
      const oque = proxima.categoria_nome ? proxima.categoria_nome.toLowerCase() : 'produtos';
      dica = { regra: proxima.nome, falta, percentual: proxima.percentual, mensagem: `Leve mais ${falta} ${falta === 1 ? 'item' : 'itens'} em ${oque} e ganhe ${proxima.percentual}% de desconto.` };
    }
  }
  const porRegra = new Map();
  for (const i of itens) {
    const opcoes = [faixa[i.categoriaId], faixa.todos].filter(Boolean);
    const melhor = opcoes.sort((a, b) => b.percentual - a.percentual)[0];
    const fora = i.quantidade - i.emKit;
    if (!melhor || fora < 1) continue;
    i.descontoProgressivo = Math.round(i.preco * fora * melhor.percentual) / 100;
    const r = porRegra.get(melhor.id) || { id: melhor.id, nome: melhor.nome, percentual: melhor.percentual, desconto: 0 };
    r.desconto = centavos(r.desconto + i.descontoProgressivo);
    porRegra.set(melhor.id, r);
  }
  const progressivo = [...porRegra.values()];
  const descontoProgressivo = centavos(progressivo.reduce((s, r) => s + r.desconto, 0));

  for (const i of itens) i.liquido = centavos(i.total - i.descontoKit - i.descontoProgressivo);
  return { kits, descontoKits, progressivo, descontoProgressivo, dica };
}

module.exports = { carregarPromocoes, limparCachePromocoes, aplicarPromocoes };
