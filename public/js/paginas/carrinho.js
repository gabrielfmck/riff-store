/* Controlador da página carrinho.html.
 * O carrinho usa localStorage para continuar disponível ao navegar entre páginas.
 * Os valores (preços, cupom, frete, prazo, Pix e parcelas) vêm sempre do servidor:
 * a cada mudança, a página pede um novo cálculo em POST /api/carrinho/calcular.
 */
// Carrinho: lista os itens do localStorage, altera quantidades e mostra os totais calculados pelo servidor.
$(function () {
  const { carrinho, moeda, esc, aviso, cupom, cep, calcularCarrinho, sincronizarCarrinho, cardProduto, registrarProdutos } = RS;
  let pedido = 0;

  // Converte os itens persistidos em linhas da tabela, incluindo o estado de carrinho vazio.
  // recalcular: false quando a tabela só reflete um cálculo que acabou de chegar.
  function desenhar(recalcular = true) {
    // Alterar uma quantidade atualiza o armazenamento e reconstrói a tabela a partir do estado salvo.
    const itens = carrinho.itens();
    const qtd = carrinho.quantidade();
    $('#carrinho-vazio').prop('hidden', itens.length > 0);
    $('#carrinho-cheio').prop('hidden', itens.length === 0);
    $('#qtd-titulo').text(itens.length ? `(${qtd} ${qtd === 1 ? 'item' : 'itens'})` : '');
    if (!itens.length) return;

    $('#itens-carrinho').html(itens.map(i => `
      <tr data-chave="${esc(i.chave)}">
        <td class="col-produto">
          <div class="d-flex align-items-center gap-3">
            <a class="rs-item-thumb" href="produto.html?slug=${encodeURIComponent(i.slug)}"><img src="${esc(i.imagem)}" alt="${esc(i.nome)}" width="84" height="84"></a>
            <div>
              <span class="rs-card-banda">${esc(i.banda)}</span>
              <a class="rs-item-nome d-block" href="produto.html?slug=${encodeURIComponent(i.slug)}">${esc(i.nome)}</a>
              ${i.tamanho ? `<span class="small text-secondary">Tamanho: <strong>${esc(i.tamanho)}</strong></span>` : ''}
              <span class="d-md-none small text-secondary d-block">${moeda(i.preco)} cada</span>
            </div>
          </div>
        </td>
        <td class="col-preco">${moeda(i.preco)}</td>
        <td>
          <div class="d-flex align-items-center gap-2">
            <div class="rs-qtd sm">
              <button type="button" data-acao="menos" aria-label="Diminuir quantidade de ${esc(i.nome)}" ${i.quantidade <= 1 ? 'disabled' : ''}><i class="bi bi-dash"></i></button>
              <input type="number" value="${i.quantidade}" min="1" max="${Math.min(i.estoque, 20)}" aria-label="Quantidade de ${esc(i.nome)}">
              <button type="button" data-acao="mais" aria-label="Aumentar quantidade de ${esc(i.nome)}" ${i.quantidade >= Math.min(i.estoque, 20) ? 'disabled' : ''}><i class="bi bi-plus"></i></button>
            </div>
            <button type="button" class="rs-remover" data-acao="remover" aria-label="Remover ${esc(i.nome)} do carrinho" title="Remover item"><i class="bi bi-trash3"></i></button>
          </div>
        </td>
        <td class="col-total text-end fw-bold">${moeda(i.preco * i.quantidade)}</td>
      </tr>`).join(''));
    if (recalcular) calcular();
  }

  // Pede o cálculo ao servidor. Respostas antigas (de cliques rápidos) são descartadas.
  function calcular() {
    if (!carrinho.itens().length) return;
    const numero = ++pedido;
    $('#total').addClass('opacity-50');
    calcularCarrinho().then(c => {
      if (numero !== pedido) return;
      // Preço, estoque ou itens podem ter mudado no servidor: o carrinho local é ajustado e redesenhado.
      const avisos = sincronizarCarrinho(c);
      $('#avisos-carrinho').html(avisos.map(a => `<div><i class="bi bi-exclamation-triangle me-1"></i>${esc(a)}</div>`).join('')).prop('hidden', !avisos.length);
      desenhar(false);
      if (carrinho.itens().length) totais(c);
    }).catch(err => aviso(err.erro, 'erro'))
      .finally(() => { if (numero === pedido) $('#total').removeClass('opacity-50'); });
  }

  // Mostra os valores recebidos do servidor; nenhuma conta de dinheiro é feita aqui.
  function totais(c) {
    $('#qtd-itens').text(c.quantidade);
    $('#subtotal').text(moeda(c.subtotal));
    $('#linhas-promocoes').html(RS.linhasPromocoes(c));
    $('#dica-progressivo').html(RS.dicaProgressivo(c));

    // Cupom
    const codigo = cupom.atual();
    if (codigo && c.cupomErro) {
      cupom.remover();
      erroCupom(c.cupomErro);
    }
    const aplicado = c.cupom;
    $('#linha-desconto').prop('hidden', !aplicado || !c.descontoCupom);
    if (aplicado) { $('#desconto-cupom').text(aplicado.codigo); $('#desconto').text(`- ${moeda(c.descontoCupom)}`); }
    $('#form-cupom, #cupom-msg').prop('hidden', !!aplicado);
    $('#cupom-aplicado').prop('hidden', !aplicado);
    $('#cupom-aplicado-codigo').text(aplicado ? aplicado.codigo : '');
    $('#cupom-aplicado-descricao').text(aplicado ? aplicado.descricao : '');

    // Frete e prazo
    if (c.frete) {
      $('#frete').html(c.frete.valor === 0 ? '<span class="text-success">Grátis</span>' : moeda(c.frete.valor));
      $('#frete-destino').text(`(${c.frete.uf})`);
      const de = RS.data(c.frete.previsao.de).slice(0, 5);
      const ate = RS.data(c.frete.previsao.ate).slice(0, 5);
      $('#prazo-entrega').html(`<i class="bi bi-truck me-1"></i>Entrega em ${c.frete.prazo.min} a ${c.frete.prazo.max} dias úteis: <strong>entre ${de} e ${ate}</strong>${c.frete.porCupom ? ' · frete grátis pelo cupom' : ''}`);
    } else {
      $('#frete').html('<span class="small text-secondary">Informe o CEP</span>');
      $('#frete-destino').text('');
      $('#prazo-entrega').text('');
    }

    $('#total').text(moeda(c.total));
    // Cashback: quanto esta compra devolve e, para quem está logado, o saldo que pode ser usado no checkout.
    const cb = c.cashback;
    $('#cashback-carrinho').prop('hidden', !(cb && (cb.ganho > 0 || cb.saldo > 0))).html(cb ? [
      cb.ganho > 0 ? `<i class="bi bi-cash-coin" aria-hidden="true"></i> Você ganha <strong>${moeda(cb.ganho)}</strong> de cashback nesta compra.` : '',
      cb.saldo > 0 ? `Seu saldo é de <strong>${moeda(cb.saldo)}</strong>: use no pagamento.` : ''
    ].filter(Boolean).join('<br>') : '');
    $('#total-pix').html(`<strong class="text-success">${moeda(c.pix.total)}</strong> no Pix <span class="text-secondary">(${c.pix.percentual}% de desconto nos produtos)</span>`);
    const sem = c.parcelas.filter(p => !p.juros).pop();
    $('#parcelas').text(sem && sem.n > 1 ? `ou em até ${sem.n}x de ${moeda(sem.valor)} sem juros no cartão` : 'Pagamento à vista no cartão');

    // Barra de frete grátis
    const g = c.freteGratis;
    $('#frete-progresso').attr('aria-valuenow', g.percentual).find('div').css('width', `${g.percentual}%`);
    $('#frete-msg').html(g.falta > 0
      ? `Faltam <strong>${moeda(g.falta)}</strong> em produtos para você ganhar <strong>frete grátis</strong>!`
      : '<i class="bi bi-check-circle-fill text-success"></i> Você ganhou <strong>frete grátis</strong>!');

    // Sugestões para completar o valor do frete grátis
    const sugestoes = c.sugestoes || [];
    registrarProdutos(sugestoes);
    $('#lista-sugestoes').html(sugestoes.map(p => `<div class="col">${cardProduto(p)}</div>`).join(''));
    $('#sugestoes').prop('hidden', !sugestoes.length);
  }

  $('#itens-carrinho')
    .on('click', '[data-acao]', function () {
      const $tr = $(this).closest('tr');
      const chave = $tr.data('chave');
      const item = carrinho.itens().find(i => i.chave === chave);
      if (!item) return;
      const acao = $(this).data('acao');
      if (acao === 'remover') {
        $tr.fadeOut(250, () => { carrinho.remover(chave); aviso('Item removido do carrinho.', 'info'); });
        return;
      }
      carrinho.alterar(chave, item.quantidade + (acao === 'mais' ? 1 : -1));
    })
    .on('change', 'input', function () {
      carrinho.alterar($(this).closest('tr').data('chave'), parseInt(this.value, 10) || 1);
    });

  // Cupom de desconto: o servidor confere as regras e devolve a mensagem para cada caso.
  function erroCupom(msg) {
    $('#cupom-codigo').toggleClass('is-invalid', !!msg);
    $('#cupom-erro').text(msg || '').prop('hidden', !msg);
  }
  $('#form-cupom').on('submit', function (e) {
    e.preventDefault();
    const codigo = $('#cupom-codigo').val().trim().toUpperCase();
    if (!codigo) { erroCupom('Digite o código do cupom.'); return; }
    const $btn = $(this).find('button').prop('disabled', true);
    calcularCarrinho({ cupom: codigo })
      .then(c => {
        if (!c.cupom) { erroCupom(c.cupomErro); return; }
        cupom.salvar(c.cupom.codigo);
        erroCupom('');
        $('#cupom-codigo').val('');
        aviso(`Cupom ${c.cupom.codigo} aplicado: ${c.cupom.descricao}.`, 'sucesso');
        totais(c);
      })
      .catch(err => erroCupom(err.erro))
      .finally(() => $btn.prop('disabled', false));
  });
  $('#cupom-codigo').on('input', () => erroCupom(''));
  $('#cupom-remover').on('click', () => { cupom.remover(); calcular(); });

  // CEP: guarda no navegador e recalcula frete e prazo no servidor.
  function erroCep(msg) {
    $('#cep-carrinho').toggleClass('is-invalid', !!msg);
    $('#cep-erro').text(msg || '').prop('hidden', !msg);
  }
  $('#cep-carrinho').val(cep.atual());
  $('#form-cep').on('submit', function (e) {
    e.preventDefault();
    const valor = $('#cep-carrinho').val().trim();
    if (!RS.regex.cep.test(valor)) { erroCep('Digite um CEP com 8 números.'); return; }
    erroCep('');
    cep.salvar(valor);
    calcular();
  });
  $('#cep-carrinho').on('input', () => erroCep(''));

  $('#esvaziar').on('click', () => {
    RS.confirmar({ titulo: 'Esvaziar o carrinho?', mensagem: 'Todos os itens serão removidos.', botao: 'Esvaziar' }).then(ok => { if (ok) carrinho.limpar(); });
  });

  $(document).on('carrinho:alterado', desenhar);

  desenhar();
});
