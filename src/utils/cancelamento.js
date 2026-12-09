/*
 * Cancelamento de pedidos. Duas situações chegam aqui:
 * - o cliente cancela um pedido que ainda não foi enviado;
 * - o prazo do Pix ou do boleto vence (pagamentos.js).
 * Nas duas, os itens voltam ao estoque e o uso do cupom é desfeito, dentro da transação
 * aberta por quem chama.
 */
const { registrarStatus } = require('./historico');
const { reverterPedido } = require('./cashback');

// Depois de enviado, o pedido já saiu da loja: a devolução segue a política de trocas.
const STATUS_CANCELAVEIS = ['recebido', 'em_separacao'];

// Erro de regra com o código HTTP que a rota deve responder.
class ErroCancelamento extends Error {
  constructor(status, mensagem) {
    super(mensagem);
    this.status = status;
  }
}

// Devolve os itens ao estoque (do produto e do tamanho), libera o cupom e desfaz o cashback do pedido.
async function devolverPedido(conn, pedidoId) {
  const [itens] = await conn.query('SELECT produto_id, variacao_id, quantidade FROM itens_pedido WHERE pedido_id = ?', [pedidoId]);
  for (const i of itens) {
    await conn.query('UPDATE produtos SET estoque = estoque + ? WHERE id = ?', [i.quantidade, i.produto_id]);
    if (i.variacao_id) await conn.query('UPDATE produto_variacoes SET estoque = estoque + ? WHERE id = ?', [i.quantidade, i.variacao_id]);
  }
  // Sem o registro de uso, o limite por cliente e o limite total do cupom voltam a contar esta vaga.
  await conn.query('DELETE FROM cupons_uso WHERE pedido_id = ?', [pedidoId]);
  // Cashback: o saldo usado volta para o cliente e o crédito recebido pelo pedido é retirado.
  await reverterPedido(conn, pedidoId);
}

/*
 * Cancela um pedido do cliente. Devolve { estornado }: true quando o pagamento já tinha sido
 * aprovado (o valor é estornado, de forma simulada) e false quando nada chegou a ser pago.
 * usuarioId = null é o painel administrativo cancelando: aí o dono do pedido não é conferido.
 */
async function cancelarPedido(conn, pedidoId, usuarioId) {
  // FOR UPDATE trava o pedido: dois cliques, ou o vencimento do Pix no mesmo instante,
  // não devolvem o estoque duas vezes.
  const [[pedido]] = await conn.query(
    'SELECT id, usuario_id, status, situacao_pagamento FROM pedidos WHERE id = ? FOR UPDATE', [pedidoId]
  );
  // Um pedido de outra conta recebe a mesma resposta de um pedido inexistente.
  if (!pedido || (usuarioId !== null && pedido.usuario_id !== usuarioId)) throw new ErroCancelamento(404, 'Pedido não encontrado.');
  if (pedido.status === 'cancelado') throw new ErroCancelamento(409, 'Este pedido já está cancelado.');
  if (!STATUS_CANCELAVEIS.includes(pedido.status)) {
    throw new ErroCancelamento(409, 'Este pedido já foi enviado e não pode mais ser cancelado. Veja a política de trocas e devoluções.');
  }

  const estornado = pedido.situacao_pagamento === 'aprovado';
  await conn.query(
    "UPDATE pedidos SET status = 'cancelado', situacao_pagamento = ? WHERE id = ?",
    [estornado ? 'estornado' : 'cancelado', pedido.id]
  );
  await registrarStatus(conn, pedido.id, 'cancelado');
  await devolverPedido(conn, pedido.id);
  return { estornado };
}

module.exports = { STATUS_CANCELAVEIS, ErroCancelamento, devolverPedido, cancelarPedido };
