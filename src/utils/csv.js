// Geração de planilhas CSV no formato que o Excel em português abre direto:
// UTF-8 com BOM, colunas separadas por ";" e números com vírgula decimal.

// Textos que começam com = + - @ (ou tabulação e retorno) seriam lidos como fórmula pela planilha.
// Um apóstrofo na frente faz a célula ser tratada como texto (proteção contra injeção de CSV).
const INICIO_FORMULA = /^[=+\-@\t\r]/;

function celula(valor) {
  if (valor === null || valor === undefined) return '';
  // Inteiros ficam como estão; valores com centavos sempre com duas casas (309,70).
  if (typeof valor === 'number') return Number.isFinite(valor) ? (Number.isInteger(valor) ? String(valor) : valor.toFixed(2).replace('.', ',')) : '';
  if (valor instanceof Date) {
    // Data e hora locais (as mesmas mostradas no painel), no formato dd/mm/aaaa hh:mm
    const d = n => String(n).padStart(2, '0');
    return `${d(valor.getDate())}/${d(valor.getMonth() + 1)}/${valor.getFullYear()} ${d(valor.getHours())}:${d(valor.getMinutes())}`;
  }
  let s = String(valor);
  if (INICIO_FORMULA.test(s)) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// cabecalho: ['Coluna', ...]; linhas: [[valor, ...], ...]
function gerarCsv(cabecalho, linhas) {
  return '﻿' + [cabecalho, ...linhas].map(l => l.map(celula).join(';')).join('\r\n') + '\r\n';
}

// Envia o CSV como download com um nome de arquivo seguro.
function enviarCsv(res, nomeArquivo, cabecalho, linhas) {
  const nome = nomeArquivo.replace(/[^\w.-]/g, '_');
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${nome}"`,
    'Cache-Control': 'no-store'
  });
  res.send(gerarCsv(cabecalho, linhas));
}

module.exports = { celula, gerarCsv, enviarCsv };
