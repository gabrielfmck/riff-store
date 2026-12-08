/* Controlador da página pedido-confirmado.html.
 * Mostra o número do pedido, as instruções do pagamento simulado e os próximos passos.
 * Pix: QR Code e código copia e cola, com contagem até o vencimento real gravado no pedido.
 * Boleto: linha digitável e vencimento. Cartão: bandeira, final e parcelas.
 */
$(function () {
  const { api, esc, moeda, dataHora, aviso, exigirLogin, parametro, montarContagem } = RS;
  const id = parseInt(parametro('id'), 10);
  const numero = n => `#${String(n).padStart(4, '0')}`;
  const SITUACOES = { pendente: 'Aguardando pagamento', aprovado: 'Pagamento aprovado', expirado: 'Pagamento vencido', cancelado: 'Pagamento cancelado', estornado: 'Pagamento estornado' };

  function erro() {
    $('#confirmacao-carregando').remove();
    $('#confirmacao-erro').prop('hidden', false);
  }
  if (!id) return erro();

  exigirLogin().then(carregar);

  function carregar() {
    return api('GET', `/api/pedidos/${id}`).then(montar).catch(erro);
  }

  function montar(p) {
    document.title = `Pedido ${numero(p.id)} | Riff Store`;
    const pg = p.pagamento;
    const cancelado = p.status === 'cancelado';
    $('#pedido-numero').text(numero(p.id));
    $('#pedido-data').text(`Feito em ${dataHora(p.criadoEm)} · confirmação enviada para ${p.cliente.email} (simulado)`);
    $('#confirmacao-titulo').text(cancelado ? 'Pedido cancelado' : pg.situacao === 'aprovado' ? 'Pedido confirmado!' : 'Pedido recebido!');
    $('#confirmacao-icone').toggleClass('rs-sucesso-icone-alerta', cancelado)
      .html(`<i class="bi ${cancelado ? 'bi-x-lg' : pg.situacao === 'aprovado' ? 'bi-check-lg' : 'bi-hourglass-split'}" aria-hidden="true"></i>`);

    $('#pagamento-situacao').attr('class', `rs-situacao rs-situacao-${pg.situacao}`).text(SITUACOES[pg.situacao]);
    $('#pagamento-conteudo').html(conteudoPagamento(p));
    if (pg.forma === 'pix' && pg.situacao === 'pendente') desenharQr(pg.codigo);
    if (pg.situacao === 'pendente') {
      // Ao vencer, a página recarrega: o servidor cancela o pedido e devolve os itens ao estoque.
      montarContagem($('#pagamento-contagem'), pg.expiraEm, () => setTimeout(carregar, 1500));
    }

    $('#lista-passos').html(passos(p).map(([texto, feito]) => `<li class="${feito ? 'feito' : ''}">${texto}</li>`).join(''));

    $('#confirmacao-itens').html(p.itens.map(i => `
      <li class="d-flex gap-3 align-items-center mb-3">
        <a class="rs-item-thumb" style="width:56px;height:56px" href="produto.html?slug=${encodeURIComponent(i.slug)}"><img src="${esc(i.imagem)}" alt="" width="56" height="56" loading="lazy"></a>
        <div class="flex-grow-1 small"><div class="fw-semibold lh-sm">${esc(i.nome_produto)}</div><span class="text-secondary">${i.quantidade}x ${moeda(i.preco_unitario)}${i.tamanho ? ` · ${esc(i.tamanho)}` : ''}</span></div>
        <strong class="small">${moeda(i.quantidade * i.preco_unitario)}</strong>
      </li>`).join(''));
    const v = p.valores;
    const linha = (rotulo, valor, classe = '') => `<div class="rs-resumo-linha ${classe}"><span>${rotulo}</span><strong>${valor}</strong></div>`;
    $('#confirmacao-valores').html(
      linha('Subtotal', moeda(v.subtotal)) +
      (Number(v.descontoPromocoes) > 0 ? linha(`Promoções${v.promocoes ? `<br><small class="text-secondary fw-normal">${esc(v.promocoes)}</small>` : ''}`, `- ${moeda(v.descontoPromocoes)}`, 'rs-resumo-desconto') : '') +
      (Number(v.desconto) > 0 ? linha(`Cupom ${esc(v.cupom)}`, `- ${moeda(v.desconto)}`, 'rs-resumo-desconto') : '') +
      (Number(v.descontoPagamento) > 0 ? linha('Desconto Pix', `- ${moeda(v.descontoPagamento)}`, 'rs-resumo-desconto') : '') +
      (Number(v.cashbackUsado) > 0 ? linha('Saldo de cashback', `- ${moeda(v.cashbackUsado)}`, 'rs-resumo-desconto') : '') +
      linha('Frete', Number(v.frete) ? moeda(v.frete) : '<span class="text-success">Grátis</span>') +
      (Number(v.juros) > 0 ? linha('Juros do parcelamento', moeda(v.juros)) : '') +
      `<div class="rs-resumo-linha rs-resumo-total"><span>Total</span><span>${moeda(v.total)}</span></div>` +
      // O cashback entra no saldo quando o pagamento é aprovado; pedido cancelado não gera cashback.
      (Number(v.cashbackGanho) > 0 && !cancelado
        ? `<p class="rs-cashback-aviso mt-3 mb-0"><i class="bi bi-cash-coin" aria-hidden="true"></i> ${pg.situacao === 'aprovado'
          ? `Você ganhou <strong>${moeda(v.cashbackGanho)}</strong> de cashback. <a href="conta.html#cashback">Ver saldo</a>`
          : `Você ganha <strong>${moeda(v.cashbackGanho)}</strong> de cashback quando o pagamento for confirmado.`}</p>`
        : ''));
    const e = p.entrega;
    $('#confirmacao-entrega').html(`${esc(p.cliente.nome)}<br>${esc(e.endereco)}, ${esc(e.numero)}${e.complemento ? ` – ${esc(e.complemento)}` : ''}<br>
      ${esc(e.bairro)} – ${esc(e.cidade)}/${esc(e.uf)} · CEP ${esc(e.cep)}${e.prazoMax ? `<br><span class="text-secondary">Prazo: ${e.prazoMin} a ${e.prazoMax} dias úteis após a confirmação do pagamento.</span>` : ''}`);

    $('#confirmacao-carregando').remove();
    $('#confirmacao').prop('hidden', false);
  }

  // Instruções de cada forma de pagamento; os códigos vêm do servidor (gravados no pedido).
  function conteudoPagamento(p) {
    const pg = p.pagamento;
    const total = moeda(p.valores.total);
    if (pg.situacao === 'expirado') {
      return `<p class="mb-2">O prazo para pagar ${pg.forma === 'pix' ? 'o Pix' : 'o boleto'} terminou, então o pedido foi cancelado e os itens voltaram ao estoque.</p>
        <a href="produtos.html" class="btn btn-rs-sec btn-sm">Fazer um novo pedido</a>`;
    }
    // Pedido cancelado pelo cliente: nada foi pago ("cancelado") ou o valor volta ("estornado").
    if (pg.situacao === 'cancelado' || pg.situacao === 'estornado') {
      return `<p class="mb-2">${pg.situacao === 'estornado'
        ? `Você cancelou este pedido. O valor de <strong>${total}</strong> será estornado (simulação) e os itens voltaram ao estoque.`
        : 'Você cancelou este pedido antes do pagamento. Nenhum valor foi cobrado e os itens voltaram ao estoque.'}</p>
        <a href="produtos.html" class="btn btn-rs-sec btn-sm">Fazer um novo pedido</a>`;
    }
    if (pg.situacao === 'aprovado') {
      const detalhe = pg.forma === 'cartao'
        ? `${esc(pg.bandeira || 'Cartão')} final ${esc(pg.cartaoFinal || '')} · ${pg.parcelas}x${pg.parcelas > 1 ? ` de ${moeda(p.valores.total / pg.parcelas)}` : ''}`
        : `${pg.forma === 'pix' ? 'Pix' : 'Boleto'} de ${total}`;
      return `<p class="mb-1"><i class="bi bi-check-circle-fill text-success me-1" aria-hidden="true"></i>Pagamento de <strong>${total}</strong> aprovado${pg.pagoEm ? ` em ${dataHora(pg.pagoEm)}` : ''}.</p>
        <p class="small text-secondary mb-0">${detalhe}</p>`;
    }
    const simular = `<button type="button" class="btn btn-rs-sec btn-sm" id="simular-pagamento"><i class="bi bi-magic me-1" aria-hidden="true"></i>Simular pagamento</button>
      <p class="small text-secondary mt-2 mb-0">Projeto acadêmico: nenhum banco é consultado. O botão acima simula a confirmação.</p>`;
    if (pg.forma === 'pix') {
      return `<div class="row g-4 align-items-center">
          <div class="col-sm-5"><div class="rs-pix-qr" id="pix-qr" role="img" aria-label="QR Code do Pix de ${total}"></div></div>
          <div class="col-sm-7">
            <p class="mb-2">Abra o app do seu banco, escolha <strong>Pix → Ler QR Code</strong> ou cole o código abaixo. Valor: <strong>${total}</strong>.</p>
            <p class="small mb-1">O código vence em:</p>
            <div id="pagamento-contagem" class="mb-2"></div>
          </div>
        </div>
        <label for="codigo-pagamento" class="form-label small fw-semibold mt-3">Pix copia e cola</label>
        <textarea class="form-control rs-codigo-pagamento" id="codigo-pagamento" rows="3" readonly>${esc(pg.codigo)}</textarea>
        <div class="d-flex flex-wrap gap-2 mt-2">
          <button type="button" class="btn btn-rs btn-sm" data-copiar="#codigo-pagamento"><i class="bi bi-clipboard me-1" aria-hidden="true"></i>Copiar código</button>
          ${simular}
        </div>`;
    }
    return `<p class="mb-2">Pague o boleto de <strong>${total}</strong> no app do banco, em lotéricas ou agências até <strong>${dataHora(pg.expiraEm)}</strong>.</p>
      <p class="small mb-1">Vence em:</p>
      <div id="pagamento-contagem" class="mb-3"></div>
      <label for="codigo-pagamento" class="form-label small fw-semibold">Linha digitável</label>
      <textarea class="form-control rs-codigo-pagamento" id="codigo-pagamento" rows="2" readonly>${esc(pg.codigo)}</textarea>
      <div class="d-flex flex-wrap gap-2 mt-2">
        <button type="button" class="btn btn-rs btn-sm" data-copiar="#codigo-pagamento"><i class="bi bi-clipboard me-1" aria-hidden="true"></i>Copiar linha digitável</button>
        ${simular}
      </div>`;
  }

  // QR Code desenhado no navegador a partir do código copia e cola (biblioteca qrcode-generator).
  function desenharQr(codigo) {
    const qr = qrcode(0, 'M');
    qr.addData(codigo);
    qr.make();
    $('#pix-qr').html(qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }));
  }

  // Linha do tempo do que acontece depois do pedido, conforme a situação atual.
  function passos(p) {
    const pago = p.pagamento.situacao === 'aprovado';
    if (p.status === 'cancelado') {
      const motivo = p.pagamento.situacao === 'estornado' ? 'Cancelamento pedido por você, com estorno do valor pago (simulação)'
        : p.pagamento.situacao === 'cancelado' ? 'Cancelamento pedido por você antes do pagamento'
          : 'Pagamento não confirmado no prazo';
      return [['Pedido registrado', true], [motivo, true], ['Pedido cancelado e itens devolvidos ao estoque', true]];
    }
    return [
      ['Pedido registrado', true],
      [pago ? 'Pagamento aprovado' : 'Pagamento: conclua dentro do prazo', pago],
      ['Separação dos produtos no nosso estoque', ['em_separacao', 'enviado', 'entregue'].includes(p.status)],
      ['Envio com código de rastreio', ['enviado', 'entregue'].includes(p.status)],
      ['Entrega no endereço informado', p.status === 'entregue']
    ];
  }

  $(document).on('click', '[data-copiar]', function () {
    const texto = $($(this).data('copiar')).val();
    const ok = () => aviso('Código copiado!', 'sucesso');
    if (navigator.clipboard) navigator.clipboard.writeText(texto).then(ok).catch(() => { $($(this).data('copiar')).trigger('select'); });
    else { $($(this).data('copiar')).trigger('select'); document.execCommand('copy'); ok(); }
  });

  $(document).on('click', '#simular-pagamento', function () {
    $(this).prop('disabled', true);
    api('POST', `/api/pedidos/${id}/pagar`)
      .then(r => { aviso(r.mensagem, 'sucesso'); carregar(); })
      .catch(err => { aviso(err.erro, 'erro'); carregar(); });
  });

  // Comprovante: abre a janela de impressão do navegador (dá para salvar em PDF).
  // O CSS de impressão (@media print) esconde cabeçalho, rodapé, botões e avisos.
  $('#imprimir-pedido').on('click', () => window.print());
});
