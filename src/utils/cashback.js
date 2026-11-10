/*
 * Cashback: parte do valor pago em produtos volta como saldo para as próximas compras.
 *
 * - O percentual é uma regra de preço editável no painel (cashback_percentual, em regras.js).
 * - O saldo é a soma dos lançamentos da tabela cashback_movimentos (créditos positivos,
 *   usos negativos). Não há coluna de saldo: o extrato é a única fonte, e não diverge.
 * - O crédito entra quando o pagamento é aprovado: na hora, no cartão; ao confirmar, no Pix e no boleto.
 * - O saldo usado em um pedido cobre só parte dos produtos (LIMITE_USO) e não gera novo cashback.
 * - Pedido cancelado: o saldo usado volta e o crédito recebido é retirado.
 */
// Parte do valor dos produtos que pode ser paga com saldo, em %. O restante (e o frete)
// sempre passa por uma forma de pagamento, então nenhum pedido fica com total zero.
const LIMITE_USO = 50;

const centavos = v => Math.round(v * 100) / 100;

// Saldo disponível. Um estorno pode deixar a soma negativa (o crédito já tinha sido gasto);
// nesse caso o cliente simplesmente não tem saldo até novos créditos cobrirem a diferença.
async function saldoDoCliente(db, usuarioId) {
  const [[linha]] = await db.query('SELECT COALESCE(SUM(valor), 0) AS saldo FROM cashback_movimentos WHERE usuario_id = ?', [usuarioId]);
  return Math.max(0, centavos(Number(linha.saldo) || 0));
}

/*
 * Contas do cashback de um carrinho.
 * produtosPagos: produtos depois de todos os descontos (promoções, cupom e Pix), sem o frete.
 * Devolve { percentual, saldo, maximo, usado, ganho }.
 */
function calcularCashback(produtosPagos, saldo, usar, percentual) {
  // Arredonda para baixo: o uso nunca passa do limite nem do saldo por causa de um centavo.
  const maximo = Math.max(0, Math.floor(Math.min(saldo, produtosPagos * LIMITE_USO / 100) * 100) / 100);
  const usado = usar ? maximo : 0;
  return {
    percentual,
    saldo,
    maximo,
    usado,
    // O que foi pago com saldo não gera cashback de novo.
    ganho: centavos((produtosPagos - usado) * percentual / 100)
  };
}

// Lança no extrato o saldo usado em um pedido (valor negativo).
async function registrarUso(conn, usuarioId, pedidoId, valor) {
  if (!(valor > 0)) return;
  await conn.query(
    "INSERT INTO cashback_movimentos (usuario_id, pedido_id, tipo, valor) VALUES (?, ?, 'uso', ?)", [usuarioId, pedidoId, -valor]
  );
}

// Credita o cashback de um pedido com pagamento aprovado. A condição NOT EXISTS garante
// um único crédito por pedido, mesmo que a rota seja chamada duas vezes.
async function creditarPedido(conn, pedidoId) {
  const [r] = await conn.query(
    `INSERT INTO cashback_movimentos (usuario_id, pedido_id, tipo, valor)
     SELECT p.usuario_id, p.id, 'credito', p.cashback_ganho
       FROM pedidos p
      WHERE p.id = ? AND p.cashback_ganho > 0 AND p.situacao_pagamento = 'aprovado'
        AND NOT EXISTS (SELECT 1 FROM cashback_movimentos m WHERE m.pedido_id = p.id AND m.tipo = 'credito')`,
    [pedidoId]
  );
  return r.affectedRows > 0;
}

// Pedido cancelado: devolve o saldo usado e retira o crédito recebido.
// Quem chama garante que isso acontece uma vez por pedido (o cancelamento trava o pedido).
async function reverterPedido(conn, pedidoId) {
  const [movimentos] = await conn.query(
    "SELECT usuario_id, tipo, valor FROM cashback_movimentos WHERE pedido_id = ? AND tipo IN ('uso', 'credito')", [pedidoId]
  );
  for (const m of movimentos) {
    await conn.query(
      'INSERT INTO cashback_movimentos (usuario_id, pedido_id, tipo, valor) VALUES (?, ?, ?, ?)',
      [m.usuario_id, pedidoId, m.tipo === 'uso' ? 'devolucao' : 'estorno', -Number(m.valor)]
    );
  }
}

module.exports = { LIMITE_USO, saldoDoCliente, calcularCashback, registrarUso, creditarPedido, reverterPedido };
