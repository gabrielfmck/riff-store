/* Controlador da página rastrear.html.
 * Consulta o pedido pelo número e pelo e-mail da compra (sem login) e mostra a linha do tempo,
 * o código de rastreio simulado e os itens. O servidor não informa endereço nem CPF nesta consulta.
 */
$(function () {
  const { api, esc, dataHora, mostrarErros, limparErros, regex } = RS;
  const NOME_STATUS = { recebido: 'Recebido', em_separacao: 'Em separação', enviado: 'Enviado', entregue: 'Entregue', cancelado: 'Cancelado' };

  // Preenche com o e-mail da sessão e o número da URL (rastrear.html?pedido=48), quando houver.
  RS.sessao().then(u => { if (u && !$('#rastrear-email').val()) $('#rastrear-email').val(u.email); });
  if (RS.parametro('pedido')) $('#rastrear-numero').val(`#${String(RS.parametro('pedido')).replace(/\D/g, '').padStart(4, '0')}`);

  $('#form-rastrear').on('submit', function (e) {
    e.preventDefault();
    const $f = $(this);
    limparErros($f);
    const dados = { numero: $('#rastrear-numero').val().trim(), email: $('#rastrear-email').val().trim() };
    const erros = {};
    if (!/\d/.test(dados.numero)) erros.numero = 'Informe o número do pedido.';
    if (!regex.email.test(dados.email)) erros.email = 'Informe o e-mail usado na compra.';
    if (Object.keys(erros).length) return mostrarErros($f, erros);
    const $btn = $f.find('button').prop('disabled', true);
    api('POST', '/api/pedidos/rastrear', dados).then(p => {
      $('#rastrear-resultado').html(`
        <article class="rs-painel">
          <div class="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-3">
            <div><span class="small text-secondary">Pedido</span><h2 class="h3 mb-0">#${String(p.id).padStart(4, '0')}</h2>
              <span class="small text-secondary">Feito em ${dataHora(p.criadoEm)} · entrega em ${esc(p.destino)}${p.prazo ? ` · prazo de ${p.prazo.min} a ${p.prazo.max} dias úteis` : ''}</span></div>
            <span class="rs-status rs-status-${esc(p.status)}">${NOME_STATUS[p.status]}</span>
          </div>
          ${RS.linhaDoTempoPedido(p)}
          <h3 class="h6 mt-3">Itens</h3>
          <ul class="list-unstyled mb-0">${p.itens.map(i => `
            <li class="d-flex align-items-center gap-2 py-1"><img src="${esc(i.imagem)}" alt="" width="40" height="40" style="object-fit:cover;border-radius:8px">
              <span class="small">${i.quantidade}x ${esc(i.nome)}${i.tamanho ? ` · ${esc(i.tamanho)}` : ''}</span></li>`).join('')}</ul>
          <p class="small text-secondary mt-3 mb-0">O código de rastreio é simulado (projeto acadêmico).</p>
        </article>`);
    }).catch(err => {
      if (Object.keys(err.campos).length) return mostrarErros($f, err.campos);
      $('#rastrear-resultado').html(`<div class="alert alert-warning" role="alert"><i class="bi bi-exclamation-triangle me-1" aria-hidden="true"></i>${esc(err.erro)}</div>`);
    }).finally(() => $btn.prop('disabled', false));
  });
});
