/*
 * Pagamentos simulados: nenhuma cobrança é feita e nenhum banco é consultado.
 * - Pix: código copia e cola no formato BR Code (EMV) com uma chave fictícia, válido por 30 minutos.
 * - Boleto: linha digitável de banco fictício (000), vencimento em 3 dias úteis.
 * - Cartão: o número é conferido (Luhn, bandeira e validade) e descartado; o pedido guarda
 *   apenas os 4 últimos dígitos e a bandeira. O CVV nunca é enviado ao servidor.
 * Pagamentos pendentes que vencem são cancelados e os itens voltam ao estoque.
 */
const PIX_MINUTOS = 30;
const BOLETO_DIAS_UTEIS = 3;
// Chave aleatória fictícia: um aplicativo de banco não encontra este recebedor.
const CHAVE_PIX_FICTICIA = '00000000-0000-4000-8000-000000000000';

// ------------------------------------------------------------------ CPF
function cpfValido(cpf) {
  const d = String(cpf || '').replace(/\D/g, '');
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  // Os dois últimos dígitos são verificadores, calculados pelos nove (e depois dez) anteriores.
  for (const tamanho of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < tamanho; i++) soma += Number(d[i]) * (tamanho + 1 - i);
    const digito = (soma * 10) % 11 % 10;
    if (digito !== Number(d[tamanho])) return false;
  }
  return true;
}
const formatarCpf = cpf => String(cpf).replace(/\D/g, '').replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');

// ------------------------------------------------------------------ Cartão
// Algoritmo de Luhn: confere o dígito verificador do número do cartão.
function luhn(numero) {
  let soma = 0;
  for (let i = 0; i < numero.length; i++) {
    let d = Number(numero[numero.length - 1 - i]);
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    soma += d;
  }
  return soma % 10 === 0;
}

// Bandeira pelos primeiros dígitos (faixas públicas das bandeiras aceitas na loja).
function detectarBandeira(numero) {
  if (/^(4011|4312|4389|4514|4576|5041|5066|5067|509|6277|6362|6363|650|6516|6550)/.test(numero)) return 'elo';
  if (/^(606282|3841)/.test(numero)) return 'hipercard';
  if (/^3[47]/.test(numero)) return 'amex';
  if (/^3(0[0-5]|[68])/.test(numero)) return 'diners';
  if (/^4/.test(numero)) return 'visa';
  if (/^(5[1-5]|2(2[2-9]|[3-6]|7[01]|720))/.test(numero)) return 'mastercard';
  return null;
}
const NOMES_BANDEIRAS = { visa: 'Visa', mastercard: 'Mastercard', elo: 'Elo', amex: 'American Express', hipercard: 'Hipercard', diners: 'Diners Club' };

// Confere os dados do cartão e devolve só o que pode ser guardado: { final, bandeira }.
function validarCartao(numeroInformado, validadeInformada) {
  const numero = String(numeroInformado || '').replace(/\D/g, '');
  const erros = {};
  const bandeira = detectarBandeira(numero);
  if (!/^\d{13,19}$/.test(numero) || !luhn(numero)) erros.cartaoNumero = 'Número de cartão inválido.';
  else if (!bandeira) erros.cartaoNumero = 'Bandeira não aceita. Use Visa, Mastercard, Elo, American Express, Hipercard ou Diners.';
  const m = /^(\d{2})\/(\d{2})$/.exec(String(validadeInformada || ''));
  const fimDoMes = m ? new Date(2000 + Number(m[2]), Number(m[1]), 0, 23, 59, 59) : null;
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 12 || fimDoMes < new Date()) erros.cartaoValidade = 'Validade inválida ou vencida.';
  return { erros, final: numero.slice(-4), bandeira };
}

// ------------------------------------------------------------------ Pix (BR Code)
// Campo EMV: identificador de 2 dígitos + tamanho de 2 dígitos + valor.
const campo = (id, valor) => `${id}${String(valor.length).padStart(2, '0')}${valor}`;

// CRC16-CCITT (polinômio 0x1021, valor inicial 0xFFFF), exigido no fim do BR Code.
function crc16(texto) {
  let crc = 0xFFFF;
  for (const c of Buffer.from(texto, 'utf8')) {
    crc ^= c << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function gerarPix(pedidoId, total) {
  const conta = campo('00', 'br.gov.bcb.pix') + campo('01', CHAVE_PIX_FICTICIA) + campo('02', 'Projeto academico - sem cobranca');
  const corpo = campo('00', '01') + campo('26', conta) + campo('52', '0000') + campo('53', '986') +
    campo('54', total.toFixed(2)) + campo('58', 'BR') + campo('59', 'RIFF STORE DEMO') + campo('60', 'MONTE CARMELO') +
    campo('62', campo('05', `RIFF${String(pedidoId).padStart(6, '0')}`)) + '6304';
  return corpo + crc16(corpo);
}

// ------------------------------------------------------------------ Boleto
// Dígito verificador módulo 10 de cada campo da linha digitável.
function modulo10(numero) {
  let soma = 0;
  [...numero].reverse().forEach((n, i) => {
    let d = Number(n) * (i % 2 === 0 ? 2 : 1);
    if (d > 9) d -= 9;
    soma += d;
  });
  return (10 - (soma % 10)) % 10;
}

// Linha digitável no formato bancário (banco fictício 000). O fator de vencimento conta
// os dias desde 07/10/1997 (até 2025) ou desde 22/02/2025, como nos boletos atuais.
function gerarLinhaDigitavel(pedidoId, total, vencimento) {
  const base = new Date(2025, 1, 22);
  const fator = String(1000 + Math.round((vencimento - base) / 86400000)).padStart(4, '0');
  const valor = String(Math.round(total * 100)).padStart(10, '0');
  const livre = `RIFF${String(pedidoId).padStart(10, '0')}0000000000`.replace(/\D/g, '0').slice(0, 25);
  const c1 = '0009' + livre.slice(0, 5);
  const c2 = livre.slice(5, 15);
  const c3 = livre.slice(15, 25);
  const fmt = (c, corte) => `${c.slice(0, corte)}.${c.slice(corte)}`;
  return `${fmt(c1 + modulo10(c1), 5)} ${fmt(c2 + modulo10(c2), 5)} ${fmt(c3 + modulo10(c3), 5)} ${modulo10(c1 + c2 + c3)} ${fator}${valor}`;
}

function somarDiasUteis(inicio, dias) {
  const d = new Date(inicio);
  let restantes = dias;
  while (restantes > 0) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() !== 0 && d.getDay() !== 6) restantes--;
  }
  return d;
}

// Dados de pagamento gravados com o pedido, conforme a forma escolhida.
function prepararPagamento(forma, pedidoId, total, cartao) {
  const agora = new Date();
  if (forma === 'pix') {
    return { situacao: 'pendente', expiraEm: new Date(agora.getTime() + PIX_MINUTOS * 60000), codigo: gerarPix(pedidoId, total) };
  }
  if (forma === 'boleto') {
    const vencimento = somarDiasUteis(agora, BOLETO_DIAS_UTEIS);
    vencimento.setHours(23, 59, 59, 0);
    return { situacao: 'pendente', expiraEm: vencimento, codigo: gerarLinhaDigitavel(pedidoId, total, vencimento) };
  }
  return { situacao: 'aprovado', pagoEm: agora, cartaoFinal: cartao.final, cartaoBandeira: cartao.bandeira };
}

// Cancela os pedidos com Pix ou boleto vencidos e devolve os itens ao estoque.
// Cada pedido é tratado numa transação; a condição situacao = 'pendente' impede devolver duas vezes.
async function expirarPagamentos(db) {
  const [vencidos] = await db.query(
    "SELECT id FROM pedidos WHERE situacao_pagamento = 'pendente' AND pagamento_expira_em < NOW() LIMIT 50"
  );
  for (const { id } of vencidos) {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [r] = await conn.query(
        "UPDATE pedidos SET situacao_pagamento = 'expirado', status = 'cancelado' WHERE id = ? AND situacao_pagamento = 'pendente'", [id]
      );
      if (r.affectedRows) {
        await conn.query("INSERT INTO pedidos_historico (pedido_id, status) VALUES (?, 'cancelado')", [id]);
        const [itens] = await conn.query('SELECT produto_id, variacao_id, quantidade FROM itens_pedido WHERE pedido_id = ?', [id]);
        for (const i of itens) {
          await conn.query('UPDATE produtos SET estoque = estoque + ? WHERE id = ?', [i.quantidade, i.produto_id]);
          if (i.variacao_id) await conn.query('UPDATE produto_variacoes SET estoque = estoque + ? WHERE id = ?', [i.quantidade, i.variacao_id]);
        }
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }
  return vencidos.length;
}

module.exports = {
  PIX_MINUTOS, BOLETO_DIAS_UTEIS, NOMES_BANDEIRAS,
  cpfValido, formatarCpf, luhn, detectarBandeira, validarCartao, gerarPix, gerarLinhaDigitavel, prepararPagamento, expirarPagamentos
};
