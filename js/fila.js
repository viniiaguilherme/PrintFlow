/* =========================================================================
   FILA DE IMPRESSÃO (fila.html)
   - Fila geral: impressões que ainda não foram para nenhuma impressora.
   - Cards das impressoras (acima da fila): cada uma recebe uma impressão por vez.
   Tudo filtrado pelo ?espaco_id= da URL. Carregar DEPOIS de js/script.js.
   RPCs usadas: listar_impressoras, listar_impressoes, adicionar_impressao,
   enviar_para_impressora, atualizar_status_impressao, remover_impressao.
   Nova impressão: o .3mf é lido no navegador (js/leitor-3mf.js, precisa do
   JSZip) e enviado ao bucket privado "impressoes" do Supabase Storage.

   TIMER: vive no banco (colunas timer_* de "impressoes"), então todo mundo do
   espaço vê o mesmo contador. Aqui só desenhamos: o servidor manda quantos
   segundos já foram contados (timer_decorrido_seg) e o navegador soma o tempo
   local desde que recebeu. O e-mail de "impressão finalizada" é enviado pelo
   servidor (pg_cron), não por esta página.
   ========================================================================= */
document.addEventListener('DOMContentLoaded', function () {
  var espacoId = new URLSearchParams(window.location.search).get('espaco_id');
  var container = document.getElementById('queueGroups');
  var slotsEl = document.getElementById('printerSlots');
  var historicoEl = document.getElementById('queueHistory');
  var resumo = document.getElementById('queueSummary');
  var emptyState = document.getElementById('queueEmptyState');
  var searchInput = document.getElementById('queueSearch');
  var novaBtn = document.getElementById('novaImpressaoBtn');

  if (!espacoId) {
    showToast('Atenção', 'Nenhum espaço selecionado. Escolha um em "Meus espaços".', 'error');
    setTimeout(function () { window.location.href = 'espacos.html'; }, 1500);
    return;
  }

  var ehGestor = false; // Dono ou Operador
  var ehDono = false;   // só Dono reordena a fila
  var arrastandoId = null; // id da impressão sendo arrastada na fila
  var impressoras = [];
  var jobs = [];
  var assinaturaAtual = null; // detecta mudanças vindas de outros usuários
  var permissoesProntas = obterPermissoes().then(function (d) {
    ehGestor = !!d && (d.cargo === 'Dono' || d.cargo === 'Operador');
    ehDono = !!d && d.cargo === 'Dono';
  });

  // Estilo do arrastar e soltar + lista de filamentos do modal "Enviar para impressora"
  // (injetado aqui para não depender de mexer no fila.html)
  var estiloDnd = document.createElement('style');
  estiloDnd.textContent =
    '.job-row[draggable="true"] .job-row__handle { cursor: grab; }' +
    '.job-row.is-dragging { opacity: .35; }' +
    '.job-row.drop-before { box-shadow: inset 0 2px 0 var(--color-accent); }' +
    '.job-row.drop-after { box-shadow: inset 0 -2px 0 var(--color-accent); }' +
    '.pick-item__main { display: flex; flex-direction: column; gap: 6px; min-width: 0; }' +
    '.pick-item__fils { display: flex; flex-wrap: wrap; gap: 4px 6px; }' +
    '.pick-item__fil { font-family: var(--font-mono); font-size: .6875rem; letter-spacing: .02em; padding: .15rem .5rem; border-radius: var(--radius-full); background: var(--color-info-dim); color: var(--color-info); }' +
    '.pick-item__fil--vazio { padding: 0; background: none; color: var(--color-text-tertiary); font-family: var(--font-body); font-size: .75rem; letter-spacing: 0; }';
  document.head.appendChild(estiloDnd);

  var LIMITE_ARQUIVO = 50 * 1024 * 1024; // 50 MB (limite do bucket)
  var INTERVALO_SYNC_MS = 10000;         // de quanto em quanto tempo busca mudanças dos outros usuários
  var BADGES = {
    'imprimindo': ['badge-success', 'Imprimindo'],
    'na-fila': ['badge-info', 'Na fila'],
    'pausado': ['badge-neutral', 'Pausado'],
    'erro': ['badge-danger', 'Erro'],
    'concluido': ['badge-success', 'Concluído']
  };
  var HANDLE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="18" r="1"/></svg>';
  var PRINTER_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="9" width="16" height="7" rx="1.5"/><path d="M7 9V6a2 2 0 012-2h6a2 2 0 012 2v3"/><path d="M7 16v2a1 1 0 001 1h8a1 1 0 001-1v-2"/></svg>';

  function esc(t) {
    var d = document.createElement('div');
    d.textContent = t == null ? '' : String(t);
    return d.innerHTML;
  }

  function fmtG(n) {
    return Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' g';
  }

  // 1098 -> "18m 18s" | 4000 -> "1h 6m"
  function fmtSeg(seg) {
    var h = Math.floor(seg / 3600), m = Math.floor((seg % 3600) / 60), s = seg % 60;
    var partes = [];
    if (h) partes.push(h + 'h');
    if (m) partes.push(m + 'm');
    if (s && !h) partes.push(s + 's');
    return partes.join(' ') || '0s';
  }

  /* ---------- Timer (estado vem do banco) ---------- */

  // A impressão está numa impressora, em andamento (não na fila, não concluída) e tem tempo do .3mf
  function temTimer(j) {
    return !!j.tempo_seg && !!j.impressora_id && !j.arquivado_em &&
      j.status !== 'na-fila' && j.status !== 'concluido';
  }

  // Segundos contados até agora: base do servidor + tempo local desde que a base chegou
  function decorridoSeg(j) {
    var base = Number(j.timer_decorrido_seg) || 0;
    var extra = j.timer_rodando ? (performance.now() - j._t0) / 1000 : 0;
    return Math.min(j.tempo_seg, base + extra);
  }

  function pctJob(j) {
    if (!temTimer(j)) return j.progresso;
    return Math.min(100, Math.floor(decorridoSeg(j) / j.tempo_seg * 100));
  }

  function tempoJob(j) {
    if (temTimer(j)) {
      var restante = j.tempo_seg - decorridoSeg(j);
      return restante <= 0 ? 'Finalizada' : fmtSeg(Math.ceil(restante));
    }
    if (j.status !== 'concluido' && j.tempo_seg) return fmtSeg(j.tempo_seg);
    return fmtTempo(j.tempo_min, j.status);
  }

  function fmtTempo(min, status) {
    if (status === 'concluido') return 'Concluído';
    if (!min) return '—';
    var h = Math.floor(min / 60), m = min % 60;
    return (h ? h + 'h ' : '') + (m || !h ? m + 'm' : '');
  }

  // Atualiza só os números/barra dos cards das impressoras (roda a cada segundo)
  function atualizarTimers() {
    jobs.forEach(function (j) {
      if (!j.timer_rodando || !temTimer(j)) return;
      var card = slotsEl.querySelector('.slot-job[data-id="' + j.id + '"]');
      if (!card) return;

      var pct = pctJob(j);
      var tempoEl = card.querySelector('.job-row__time');
      var fillEl = card.querySelector('.progress-bar__fill');
      var pctEl = card.querySelector('.job-progress__pct');
      if (tempoEl) tempoEl.textContent = tempoJob(j);
      if (fillEl) fillEl.style.width = pct + '%';
      if (pctEl) pctEl.textContent = pct + '%';
    });
  }

  function btn(j, acao, icone, label, perigo) {
    return '<button type="button" class="btn-icon btn-icon--sm' + (perigo ? ' btn-icon--danger' : '') +
      '" data-acao="' + acao + '" data-id="' + j.id + '" aria-label="' + label + '" title="' + label + '"><i data-lucide="' + icone + '"></i></button>';
  }

  // Baixar o .3mf: todos os membros do espaço podem (fila, impressoras e histórico)
  function baixarBtn(j) {
    return j.arquivo_path ? btn(j, 'baixar', 'download', 'Baixar arquivo .3mf') : '';
  }

  // Fila geral: "baixar", "enviar para impressora" e "excluir"
  function acoesFila(j) {
    if (ehGestor) return baixarBtn(j) + btn(j, 'editar', 'pencil', 'Editar impressão') + btn(j, 'duplicar', 'copy', 'Duplicar impressão') + btn(j, 'enviar', 'arrow-up', 'Enviar para impressora') + btn(j, 'remover', 'trash-2', 'Excluir', true);
    // Maker: baixa e duplica qualquer impressão, mas só edita e remove a própria
    return baixarBtn(j) + (j.meu ? btn(j, 'editar', 'pencil', 'Editar impressão') : '') + btn(j, 'duplicar', 'copy', 'Duplicar impressão') + (j.meu ? btn(j, 'remover', 'trash-2', 'Excluir', true) : '');
  }

  // Dentro da impressora: controles de impressão
  function acoesImpressora(j) {
    // Download sempre por último (mais à direita), depois dos controles
    return controlesImpressora(j) + baixarBtn(j);
  }

  function controlesImpressora(j) {
    if (ehGestor) {
      if (j.status === 'imprimindo') return btn(j, 'pausado', 'pause', 'Pausar') + btn(j, 'concluido', 'check', 'Concluir') + btn(j, 'erro', 'alert-triangle', 'Marcar erro', true);
      if (j.status === 'na-fila') return btn(j, 'imprimindo', 'play', 'Iniciar') + btn(j, 'remover', 'trash-2', 'Remover', true);
      if (j.status === 'pausado') return btn(j, 'imprimindo', 'play', 'Retomar') + btn(j, 'remover', 'x', 'Cancelar', true);
      // Erro: Retomar continua a mesma impressão (o timer volta de onde parou); Devolver à fila é a opção separada
      if (j.status === 'erro') return btn(j, 'imprimindo', 'play', 'Retomar') + btn(j, 'devolver', 'undo-2', 'Devolver à fila') + btn(j, 'remover', 'trash-2', 'Remover', true);
      if (j.status === 'concluido') return btn(j, 'arquivar', 'arrow-down', 'Enviar para o histórico');
      return '';
    }
    return (j.meu && j.status === 'na-fila') ? btn(j, 'remover', 'trash-2', 'Remover', true) : '';
  }

  function subtitulo(j) {
    return [j.autor || '—', j.peso_g ? fmtG(j.peso_g) : null]
      .filter(Boolean).join(' · ');
  }

  // Descrição e filamentos (ex.: "PLA branco: 2,89 g"), exibidos abaixo do nome
  function detalhesHtml(j) {
    var html = '';

    // Nome do arquivo .3mf e tempo total de impressão (fila geral e impressoras)
    var arquivoTempo = [];
    if (j.arquivo_nome) arquivoTempo.push('Arquivo: ' + j.arquivo_nome);
    if (j.tempo_seg) arquivoTempo.push('Tempo de impressão: ' + fmtSeg(j.tempo_seg));
    if (arquivoTempo.length) {
      var txtArquivo = arquivoTempo.join(' · ');
      html += '<div class="job-row__subtitle" title="' + esc(txtArquivo) + '">' + esc(txtArquivo) + '</div>';
    }

    if (j.descricao) {
      html += '<div class="job-row__subtitle" title="' + esc(j.descricao) + '">' + esc(j.descricao) + '</div>';
    }
    var fs = Array.isArray(j.filamentos) ? j.filamentos : [];
    if (fs.length) {
      html += '<div class="job-row__subtitle job-row__filaments">' + fs.map(function (f) {
        var hex = /^#[0-9a-f]{6}$/i.test(f.cor_hex || '') ? f.cor_hex : null;
        return '<span class="fil-item">' + (hex ? '<span class="fil-dot" style="background:' + hex + ';"></span>' : '') +
          esc([f.tipo, f.nome].filter(Boolean).join(' ') + ': ' + fmtG(f.g)) + '</span>';
      }).join('') + '</div>';
    }
    return html;
  }

  /* ---------- Fila geral (impressões sem impressora) ---------- */
  function linha(j, i) {
    var b = BADGES[j.status] || BADGES['na-fila'];
    return '<div class="job-row" data-id="' + j.id + '"' + (ehDono ? ' draggable="true"' : '') +
      ' data-status="' + j.status + '" data-title="' + esc((j.titulo + ' ' + (j.autor || '')).toLowerCase()) + '">' +
      '<span class="job-row__handle" aria-hidden="true"' + (ehDono ? ' title="Arraste para reordenar"' : ' style="visibility:hidden;"') + '>' + HANDLE + '</span>' +
      '<span class="job-row__index">' + String(i + 1).padStart(2, '0') + '</span>' +
      '<span class="job-material-chip">' + esc(j.material || '—') + '</span>' +
      '<div class="job-row__info"><div class="job-row__title">' + esc(j.titulo) + '</div>' +
        '<div class="job-row__subtitle">' + esc(subtitulo(j)) + '</div>' + detalhesHtml(j) + '</div>' +
      '<span class="job-row__color">' + esc(j.cor || '—') + '</span>' +
      '<div class="job-progress"><div class="job-progress__row"><div class="progress-bar"><div class="progress-bar__fill" style="width:' + j.progresso + '%;"></div></div>' +
        '<span class="job-progress__pct">' + j.progresso + '%</span></div></div>' +
      '<span class="job-row__time">' + tempoJob(j) + '</span>' +
      '<div style="display:flex; align-items:center; gap: var(--space-3);"><span class="badge ' + b[0] + '">' + b[1] + '</span>' +
        '<div class="job-row__actions">' + acoesFila(j) + '</div></div></div>';
  }

  /* ---------- Histórico (concluídas enviadas para baixo) ---------- */
  function fmtData(iso) {
    if (!iso) return null;
    return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  function nomeImpressora(id) {
    var imp = impressoras.find(function (i) { return i.id === id; });
    return imp ? imp.nome : null;
  }

  function linhaHistorico(j, i) {
    var quando = fmtData(j.concluido_em);
    var linha1 = [
      nomeImpressora(j.impressora_id) ? 'Impressora ' + nomeImpressora(j.impressora_id) : null,
      j.peso_g ? fmtG(j.peso_g) : null,
      quando ? 'concluída em ' + quando : null
    ].filter(Boolean).join(' · ');
    var linha2 = 'Na fila: ' + (j.autor || '—') +
      ' · Enviou: ' + (j.enviado_por_nome || '—') +
      ' · Retirou: ' + (j.arquivado_por_nome || '—');
    var linha3 = [
      j.arquivo_nome ? 'Arquivo: ' + j.arquivo_nome : null,
      j.tempo_seg ? 'Tempo de impressão: ' + fmtSeg(j.tempo_seg) : null
    ].filter(Boolean).join(' · ');
    return '<div class="job-row job-row--history" data-status="concluido" data-title="' +
      esc((j.titulo + ' ' + (j.autor || '') + ' ' + (j.enviado_por_nome || '') + ' ' + (j.arquivado_por_nome || '') + ' ' + (nomeImpressora(j.impressora_id) || '')).toLowerCase()) + '">' +
      '<span class="job-row__handle" aria-hidden="true" style="visibility:hidden;">' + HANDLE + '</span>' +
      '<span class="job-row__index">' + String(i + 1).padStart(2, '0') + '</span>' +
      '<span class="job-material-chip">' + esc(j.material || '—') + '</span>' +
      '<div class="job-row__info"><div class="job-row__title">' + esc(j.titulo) + '</div>' +
        '<div class="job-row__subtitle" title="' + esc(linha1) + '">' + esc(linha1) + '</div>' +
        '<div class="job-row__subtitle" title="' + esc(linha2) + '">' + esc(linha2) + '</div>' +
        (linha3 ? '<div class="job-row__subtitle" title="' + esc(linha3) + '">' + esc(linha3) + '</div>' : '') + '</div>' +
      '<span class="job-row__color">' + esc(j.cor || '—') + '</span>' +
      '<div class="job-progress"><div class="job-progress__row"><div class="progress-bar"><div class="progress-bar__fill" style="width:100%;"></div></div>' +
        '<span class="job-progress__pct">100%</span></div></div>' +
      '<span class="job-row__time">' + fmtTempo(j.tempo_min, 'concluido') + '</span>' +
      '<div style="display:flex; align-items:center; gap: var(--space-3);"><span class="badge badge-success">Concluído</span>' +
        '<div class="job-row__actions">' + baixarBtn(j) + btn(j, 'repetir', 'repeat', 'Repetir impressão') + '</div></div></div>';
  }

  /* ---------- Cards das impressoras ---------- */
  function jobDaImpressora(imp) {
    return jobs.find(function (j) { return j.impressora_id === imp.id && !j.arquivado_em; }) || null;
  }

  function slotJob(j) {
    var b = BADGES[j.status] || BADGES['na-fila'];
    var pct = pctJob(j);
    var fill = j.status === 'erro'
      ? ' style="width:' + pct + '%; background:linear-gradient(90deg, var(--color-danger), #ff8a94);"'
      : ' style="width:' + pct + '%;"';
    return '<div class="slot-job" data-id="' + j.id + '">' +
      '<div class="slot-job__top"><span class="job-material-chip">' + esc(j.material || '—') + '</span>' +
        '<div class="job-row__info"><div class="job-row__title">' + esc(j.titulo) + '</div>' +
        '<div class="job-row__subtitle">' + esc(subtitulo(j)) + '</div>' + detalhesHtml(j) + '</div></div>' +
      '<div class="job-progress"><div class="job-progress__row"><div class="progress-bar"><div class="progress-bar__fill"' + fill + '></div></div>' +
        '<span class="job-progress__pct">' + pct + '%</span></div></div>' +
      '<div class="slot-job__foot"><div class="slot-job__meta"><span class="badge ' + b[0] + '">' + b[1] + '</span>' +
        '<span class="job-row__time">' + tempoJob(j) + '</span></div>' +
        '<div class="job-row__actions">' + acoesImpressora(j) + '</div></div></div>';
  }

  function cardImpressora(imp) {
    var j = jobDaImpressora(imp);
    var dot = !j ? 'idle' : j.status === 'erro' ? 'danger' : j.status === 'pausado' ? 'warning' : j.status === 'na-fila' ? 'info' : '';
    return '<article class="card card-printer slot-card">' +
      '<div class="card-printer__head"><div class="card-printer__icon">' + PRINTER_ICON + '</div>' +
        '<div><h3 class="card-printer__name">' + esc(imp.nome) + '</h3>' +
        '<span class="card-printer__count"><span class="status-dot' + (dot ? ' status-dot--' + dot : '') + '" style="display:inline-block; margin-right:6px;"></span>' + (j ? (j.status === 'concluido' ? 'Concluída' : 'Ocupada') : 'Livre') + '</span></div></div>' +
      (j ? slotJob(j) : '<div class="slot-empty">Sem nenhuma impressão</div>') + '</article>';
  }

  function render() {
    var fila = jobs.filter(function (j) { return !j.impressora_id && !j.arquivado_em; });
    var historico = jobs.filter(function (j) { return !!j.arquivado_em; }).sort(function (a, b) {
      return new Date(b.concluido_em || 0) - new Date(a.concluido_em || 0);
    });
    var imprimindo = jobs.filter(function (j) { return j.status === 'imprimindo'; }).length;
    resumo.textContent = fila.length + ' na fila · ' + imprimindo + ' imprimindo agora';

    // Impressoras
    slotsEl.innerHTML = impressoras.length
      ? impressoras.map(cardImpressora).join('')
      : '<p class="text-muted" style="grid-column:1/-1; text-align:center; padding: var(--space-6) 0;">Este espaço ainda não tem impressoras. Cadastre uma em "Impressoras" para enviar impressões.</p>';

    // Fila geral
    container.innerHTML = '<div class="printer-group"><div class="printer-group__header">' +
      '<span class="status-dot' + (fila.length ? ' status-dot--info' : ' status-dot--idle') + '"></span>' +
      '<span class="printer-group__name">Fila geral</span>' +
      '<span class="printer-group__meta">' + fila.length + ' aguardando</span></div>' +
      (fila.length ? '<div class="printer-group__rows">' + fila.map(linha).join('') + '</div>'
                   : '<div class="printer-group__empty">Fila vazia</div>') + '</div>';

    // Histórico (mais recentes primeiro)
    historicoEl.innerHTML = '<div class="printer-group"><div class="printer-group__header">' +
      '<span class="status-dot status-dot--idle"></span>' +
      '<span class="printer-group__name">Histórico de impressões</span>' +
      '<span class="printer-group__meta">' + historico.length + ' concluída(s)</span></div>' +
      (historico.length ? '<div class="printer-group__rows">' + historico.map(linhaHistorico).join('') + '</div>'
                        : '<div class="printer-group__empty">Nenhuma impressão no histórico</div>') + '</div>';

    renderizarIconesLucide();
    aplicarFiltros();
  }

  function aplicarFiltros() {
    var termo = (searchInput.value || '').trim().toLowerCase();
    var rows = document.querySelectorAll('#queueGroups .job-row, #queueHistory .job-row');
    var algum = false;
    rows.forEach(function (r) {
      var ok = !termo || r.dataset.title.indexOf(termo) !== -1;
      r.style.display = ok ? '' : 'none';
      if (ok) algum = true;
    });
    emptyState.style.display = (!rows.length || algum) ? 'none' : '';
  }

  // Assinatura dos dados sem os campos que mudam sozinhos (o relógio do timer)
  function assinatura(listaJobs, listaImpressoras) {
    return JSON.stringify([
      listaImpressoras,
      listaJobs.map(function (j) {
        var c = Object.assign({}, j);
        delete c.timer_decorrido_seg;
        delete c._t0;
        return c;
      })
    ]);
  }

  // silencioso = true: chamada automática de sincronização (não mostra erro nem redesenha sem necessidade)
  function carregar(silencioso) {
    return Promise.all([
      permissoesProntas,
      supabaseClient.rpc('listar_impressoras', { p_espaco_id: espacoId }),
      supabaseClient.rpc('listar_impressoes', { p_espaco_id: espacoId })
    ]).then(function (r) {
      if (r[1].error || r[2].error) {
        if (!silencioso) showToast('Erro', 'Não foi possível carregar a fila.', 'error');
        return;
      }
      var agora = performance.now();
      var novasImpressoras = r[1].data || [];
      var novosJobs = (r[2].data || []).map(function (j) { j._t0 = agora; return j; });
      var nova = assinatura(novosJobs, novasImpressoras);

      impressoras = novasImpressoras;
      jobs = novosJobs; // sempre troca: renova a base do relógio de cada timer

      if (!silencioso || nova !== assinaturaAtual) {
        assinaturaAtual = nova;
        render();
      }
    });
  }

  searchInput.addEventListener('input', aplicarFiltros);

  // Relógio da tela: a cada segundo atualiza só os contadores
  setInterval(atualizarTimers, 1000);

  // Sincronização: pega mudanças feitas por outros usuários (play, pausa, nova impressão...)
  setInterval(function () {
    if (document.hidden || enviando || arrastandoId) return;
    carregar(true);
  }, INTERVALO_SYNC_MS);
  // Timer chegou a zero: o servidor conclui a impressão em até ~15 s. Enquanto isso, busca a cada 3 s.
  setInterval(function () {
    if (document.hidden || enviando || arrastandoId) return;
    var aguardando = jobs.some(function (j) {
      return j.timer_rodando && temTimer(j) && decorridoSeg(j) >= j.tempo_seg;
    });
    if (aguardando) carregar(true);
  }, 3000);

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) carregar(true);
  });

  /* ---------- Reordenar a fila geral (só Dono): arrastar e soltar ---------- */
  function limparIndicadores() {
    container.querySelectorAll('.drop-before, .drop-after').forEach(function (r) {
      r.classList.remove('drop-before', 'drop-after');
    });
  }

  function fimArrasto() {
    arrastandoId = null;
    limparIndicadores();
    container.querySelectorAll('.is-dragging').forEach(function (r) { r.classList.remove('is-dragging'); });
  }

  container.addEventListener('dragstart', function (e) {
    var row = e.target.closest ? e.target.closest('.job-row[data-id]') : null;
    if (!row || !ehDono) return;
    arrastandoId = row.getAttribute('data-id');
    row.classList.add('is-dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', arrastandoId);
  });

  container.addEventListener('dragover', function (e) {
    if (!arrastandoId) return;
    e.preventDefault();
    limparIndicadores();
    var row = e.target.closest('.job-row[data-id]');
    if (!row || row.getAttribute('data-id') === arrastandoId) return;
    var r = row.getBoundingClientRect();
    row.classList.add(e.clientY > r.top + r.height / 2 ? 'drop-after' : 'drop-before');
  });

  container.addEventListener('dragend', fimArrasto);

  container.addEventListener('drop', async function (e) {
    if (!arrastandoId) return;
    e.preventDefault();

    var origem = arrastandoId;
    var alvo = e.target.closest('.job-row[data-id]');
    var depois = alvo && alvo.classList.contains('drop-after');
    fimArrasto();
    if (!alvo || alvo.getAttribute('data-id') === origem) return;

    // Nova ordem: tira a linha arrastada e coloca antes/depois da linha alvo
    var ids = Array.prototype.map.call(container.querySelectorAll('.job-row[data-id]'), function (r) {
      return r.getAttribute('data-id');
    }).filter(function (id) { return id !== origem; });
    var pos = ids.indexOf(alvo.getAttribute('data-id')) + (depois ? 1 : 0);
    ids.splice(pos, 0, origem);

    var r = await supabaseClient.rpc('reordenar_fila', {
      p_espaco_id: espacoId,
      p_ids: ids.map(Number)
    });
    if (r.error) showToast('Erro', esc(r.error.message), 'error');
    carregar();
  });

  /* ---------- Ações (delegado: o conteúdo é recriado) ---------- */
  async function tratarAcao(e) {
    var b = e.target.closest('[data-acao]');
    if (!b) return;
    var id = Number(b.getAttribute('data-id'));
    var acao = b.getAttribute('data-acao');
    var job = jobs.find(function (j) { return j.id === id; });
    var nome = job ? job.titulo : 'esta impressão';
    var r;

    if (acao === 'enviar') { abrirSelecao(job); return; }
    if (acao === 'editar') { abrirEdicao(job); return; }

    if (acao === 'baixar') {
      if (!job || !job.arquivo_path) {
        showToast('Atenção', 'Esta impressão não tem arquivo para baixar.', 'error');
        return;
      }
      var dl = await supabaseClient.storage.from('impressoes').download(job.arquivo_path);
      if (dl.error || !dl.data) {
        showToast('Erro', 'Não foi possível baixar o arquivo.', 'error');
        return;
      }
      var urlArquivo = URL.createObjectURL(dl.data);
      var link = document.createElement('a');
      link.href = urlArquivo;
      link.download = job.arquivo_nome || (job.titulo + '.3mf');
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () { URL.revokeObjectURL(urlArquivo); }, 1000);
      return;
    }

    if (acao === 'duplicar') {
      r = await supabaseClient.rpc('duplicar_impressao', { p_impressao_id: id });
      if (r.error) { showToast('Erro', esc(r.error.message), 'error'); carregar(); return; }
      showToast('Sucesso', '"' + esc(nome) + '" foi duplicada e está no fim da fila.', 'success');
      carregar();
      return;
    }

    if (acao === 'repetir') {
      var confirmarRepeticao = await confirmarAcao({
        titulo: 'Repetir impressão',
        mensagem: 'Repetir "' + nome + '"? Uma nova impressão será adicionada ao fim da fila.',
        textoConfirmar: 'Repetir'
      });
      if (!confirmarRepeticao) return;
      r = await supabaseClient.rpc('repetir_impressao', { p_impressao_id: id });
      if (r.error) { showToast('Erro', esc(r.error.message), 'error'); return; }
      showToast('Sucesso', '"' + esc(nome) + '" foi adicionada ao fim da fila!', 'success');
      carregar();
      return;
    }

    if (acao === 'arquivar') {
      r = await supabaseClient.rpc('arquivar_impressao', { p_impressao_id: id });
      if (r.error) { showToast('Erro', esc(r.error.message), 'error'); return; }
      showToast('Histórico', '"' + esc(nome) + '" foi para o histórico e a impressora está livre.', 'success');
      carregar();
      return;
    }

    if (acao === 'concluido') {
      var ok = await confirmarConclusao(nome);
      if (!ok) return;
    }

    if (acao === 'erro') {
      // Quem recebe o alerta: quem pôs a impressão na fila e quem a enviou para a impressora
      var quemFila = job && job.autor;
      var quemImpressora = job && job.enviado_por_nome;
      var destino;
      if (quemFila && quemImpressora && quemFila === quemImpressora) {
        destino = quemFila + ', que enviou esta impressão para a fila e para a impressora';
      } else if (quemFila && quemImpressora) {
        destino = 'quem enviou esta impressão para a fila (' + quemFila + ') e para a impressora (' + quemImpressora + ')';
      } else {
        destino = 'quem enviou esta impressão para a fila e para a impressora';
      }
      var okErro = await confirmarAcao({
        titulo: 'Marcar erro na impressão',
        mensagem: 'Marcar "' + nome + '" com erro? Um alerta será enviado, no campo de notificações e por e-mail, para ' + destino + '. A impressão fica parada até ser retomada ou devolvida à fila.',
        textoConfirmar: 'Marcar erro e enviar alerta',
        perigo: true
      });
      if (!okErro) return;
    }

    if (acao === 'remover') {
      var confirmarRemocao = await confirmarAcao({
        titulo: 'Remover impressão',
        mensagem: 'Remover "' + nome + '"?',
        textoConfirmar: 'Remover',
        perigo: true
      });
      if (!confirmarRemocao) return;
      r = await supabaseClient.rpc('remover_impressao', { p_impressao_id: id });
      if (!r.error && job && job.arquivo_path) {
        // Limpeza do arquivo (best effort: o banco só deixa apagar arquivo que não está mais em uso)
        supabaseClient.storage.from('impressoes').remove([job.arquivo_path]).catch(function () {});
      }
    } else if (acao === 'devolver') {
      r = await supabaseClient.rpc('enviar_para_impressora', { p_impressao_id: id, p_impressora_id: null });
    } else {
      // O timer é controlado pelo banco: 'imprimindo' inicia/retoma; pausado/erro/concluido congelam
      r = await supabaseClient.rpc('atualizar_status_impressao', { p_impressao_id: id, p_status: acao });
    }
    if (r.error) { showToast('Erro', esc(r.error.message), 'error'); return; }
    if (acao === 'erro') {
      showToast('Alerta enviado', 'O erro em "' + esc(nome) + '" foi registrado e os responsáveis foram avisados por notificação e por e-mail.', 'success');
    }
    carregar();
  }
  container.addEventListener('click', tratarAcao);
  slotsEl.addEventListener('click', tratarAcao);
  historicoEl.addEventListener('click', tratarAcao);

  /* ---------- Modal "Enviar para impressora" ---------- */
  var selecaoEl = document.createElement('div');
  selecaoEl.innerHTML =
    '<div class="modal-overlay" id="enviarOverlay"><div class="modal">' +
      '<div class="modal__head"><h3 class="modal__title">Enviar para impressora</h3>' +
      '<button class="modal__close" type="button" id="enviarClose" aria-label="Fechar"><i data-lucide="x"></i></button></div>' +
      '<div class="modal__body"><p id="enviarMsg"></p><div class="pick-list" id="enviarLista" style="margin-top: var(--space-4);"></div></div>' +
      '<div class="modal__actions"><button type="button" class="btn btn-outline" id="enviarCancelar">Cancelar</button></div>' +
    '</div></div>';
  document.body.appendChild(selecaoEl);
  renderizarIconesLucide();

  var enviarOverlay = document.getElementById('enviarOverlay');
  var enviarLista = document.getElementById('enviarLista');
  var enviarAlvoId = null;

  function fecharSelecao() {
    enviarOverlay.classList.remove('is-open');
    enviarAlvoId = null;
  }

  // Cores dos filamentos carregados na impressora (ex.: "PLA Branco", "PETG Preto")
  function coresImpressoraHtml(imp) {
    var fs = Array.isArray(imp.filamentos) ? imp.filamentos : [];
    if (!fs.length) {
      return '<span class="pick-item__fil pick-item__fil--vazio">Nenhum filamento carregado</span>';
    }
    return fs.map(function (f) {
      return '<span class="pick-item__fil">' + esc([f.tipo, f.nome].filter(Boolean).join(' ')) + '</span>';
    }).join('');
  }

  function abrirSelecao(job) {
    if (!job) return;
    if (!impressoras.length) {
      showToast('Atenção', 'Cadastre uma impressora antes de enviar uma impressão.', 'error');
      return;
    }
    enviarAlvoId = job.id;
    document.getElementById('enviarMsg').textContent = 'Escolha a impressora para "' + job.titulo + '".';
    enviarLista.innerHTML = impressoras.map(function (imp) {
      var ocupada = jobDaImpressora(imp);
      return '<button type="button" class="pick-item" data-imp-id="' + imp.id + '"' + (ocupada ? ' disabled' : '') + '>' +
        '<span class="pick-item__main">' +
          '<span class="pick-item__name">' + esc(imp.nome) + '</span>' +
          '<span class="pick-item__fils">' + coresImpressoraHtml(imp) + '</span>' +
        '</span>' +
        '<span class="pick-item__state">' + (ocupada ? 'Ocupada' : 'Livre') + '</span></button>';
    }).join('');
    enviarOverlay.classList.add('is-open');
  }

  enviarLista.addEventListener('click', async function (e) {
    var item = e.target.closest('[data-imp-id]');
    if (!item || item.disabled || enviarAlvoId == null) return;

    var impId = Number(item.getAttribute('data-imp-id'));
    var imp = impressoras.find(function (i) { return i.id === impId; });
    var alvo = enviarAlvoId;
    enviarLista.querySelectorAll('button').forEach(function (b) { b.disabled = true; });

    var r = await supabaseClient.rpc('enviar_para_impressora', { p_impressao_id: alvo, p_impressora_id: impId });
    if (r.error) {
      showToast('Erro', esc(r.error.message), 'error');
      fecharSelecao();
      carregar();
      return;
    }
    showToast('Sucesso', 'Impressão enviada para ' + esc(imp ? imp.nome : 'a impressora') + '!', 'success');
    fecharSelecao();
    carregar();
  });

  document.getElementById('enviarClose').addEventListener('click', fecharSelecao);
  document.getElementById('enviarCancelar').addEventListener('click', fecharSelecao);
  enviarOverlay.addEventListener('click', function (e) { if (e.target === enviarOverlay) fecharSelecao(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && enviarOverlay.classList.contains('is-open')) fecharSelecao();
  });

  /* ---------- Modal "Editar impressão" ----------
     Edita nome, descrição e a cor de cada filamento. Tempo, peso e tipo do filamento
     vêm do .3mf e não mudam. Permissões = as de excluir (o banco confere: editar_impressao). */
  var editarEl = document.createElement('div');
  editarEl.innerHTML =
    '<div class="modal-overlay" id="editarOverlay"><div class="modal" style="max-width: 580px;">' +
      '<div class="modal__head"><h3 class="modal__title">Editar impressão</h3>' +
      '<button class="modal__close" type="button" id="editarClose" aria-label="Fechar"><i data-lucide="x"></i></button></div>' +
      '<div class="modal__body"><form id="editarForm" autocomplete="off">' +
        '<div class="form-group"><label class="form-label" for="editTitulo">Nome da peça</label>' +
          '<input class="form-input" type="text" id="editTitulo" maxlength="80" required></div>' +
        '<div class="form-group"><label class="form-label" for="editDescricao">Descrição</label>' +
          '<textarea class="form-textarea" id="editDescricao" rows="2" maxlength="300" placeholder="Opcional"></textarea></div>' +
        '<div class="form-group" style="margin-bottom:0;"><label class="form-label">Cor de cada filamento</label>' +
          '<div class="fil-inputs" id="editFilInputs"></div>' +
          '<span class="form-hint">O tempo e o filamento gasto vêm do arquivo .3mf e não mudam.</span></div>' +
      '</form></div>' +
      '<div class="modal__actions"><button type="button" class="btn btn-outline" id="editarCancelar">Cancelar</button>' +
        '<button type="submit" form="editarForm" class="btn btn-primary" id="editarSubmit">Salvar</button></div>' +
    '</div></div>';
  document.body.appendChild(editarEl);
  renderizarIconesLucide();

  var editarOverlay = document.getElementById('editarOverlay');
  var editarSubmit = document.getElementById('editarSubmit');
  var editarAlvoId = null;
  var salvandoEdicao = false;

  function fecharEdicao() {
    if (salvandoEdicao) return;
    editarOverlay.classList.remove('is-open');
    editarAlvoId = null;
  }

  function abrirEdicao(job) {
    if (!job) return;
    editarAlvoId = job.id;
    document.getElementById('editTitulo').value = job.titulo || '';
    document.getElementById('editDescricao').value = job.descricao || '';

    // Um campo por filamento da impressão (preenchido por DOM, sem montar HTML com texto digitado)
    var grade = document.getElementById('editFilInputs');
    grade.innerHTML = '';
    (Array.isArray(job.filamentos) ? job.filamentos : []).forEach(function (f) {
      var col = document.createElement('div');
      col.className = 'fil-inputs__col';
      var label = document.createElement('label');
      label.className = 'form-hint';
      label.textContent = 'Filamento ' + f.slot + (f.tipo ? ' · ' + f.tipo : '');
      var input = document.createElement('input');
      input.className = 'form-input';
      input.type = 'text';
      input.maxLength = 30;
      input.placeholder = '-';
      input.setAttribute('data-slot', f.slot);
      input.value = f.nome || '';
      col.appendChild(label);
      col.appendChild(input);
      grade.appendChild(col);
    });

    editarOverlay.classList.add('is-open');
    document.getElementById('editTitulo').focus();
  }

  document.getElementById('editarClose').addEventListener('click', fecharEdicao);
  document.getElementById('editarCancelar').addEventListener('click', fecharEdicao);
  editarOverlay.addEventListener('click', function (e) { if (e.target === editarOverlay) fecharEdicao(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && editarOverlay.classList.contains('is-open')) fecharEdicao();
  });

  document.getElementById('editarForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    if (editarAlvoId == null || salvandoEdicao) return;

    var titulo = document.getElementById('editTitulo').value.trim();
    if (!titulo) {
      showToast('Atenção', 'Informe o nome da peça.', 'error');
      return;
    }

    var cores = {};
    document.querySelectorAll('#editFilInputs input[data-slot]').forEach(function (inp) {
      cores[inp.getAttribute('data-slot')] = inp.value.trim();
    });

    salvandoEdicao = true;
    editarSubmit.disabled = true;
    editarSubmit.textContent = 'Salvando...';

    var r = await supabaseClient.rpc('editar_impressao', {
      p_impressao_id: editarAlvoId,
      p_titulo: titulo,
      p_descricao: document.getElementById('editDescricao').value.trim() || null,
      p_cores: cores
    });

    salvandoEdicao = false;
    editarSubmit.disabled = false;
    editarSubmit.textContent = 'Salvar';

    if (r.error) {
      showToast('Erro', esc(r.error.message), 'error');
      return;
    }

    fecharEdicao();
    showToast('Sucesso', 'Impressão atualizada!', 'success');
    carregar();
  });

  /* ---------- Modal "Nova impressão" (arquivo .3mf + 4 filamentos) ---------- */
  var modal = document.createElement('div');
  modal.innerHTML =
    '<div class="modal-overlay" id="impressaoOverlay"><div class="modal" style="max-width: 580px;">' +
      '<div class="modal__head"><h3 class="modal__title">Nova impressão</h3>' +
      '<button class="modal__close" type="button" id="impressaoClose" aria-label="Fechar"><i data-lucide="x"></i></button></div>' +
      '<div class="modal__body"><form id="impressaoForm" autocomplete="off">' +
        '<div class="form-group"><label class="form-label" for="impTitulo">Nome da peça</label>' +
          '<input class="form-input" type="text" id="impTitulo" placeholder="Ex: Chaveiro" maxlength="80" required></div>' +
        '<div class="form-group"><label class="form-label" for="impDescricao">Descrição</label>' +
          '<textarea class="form-textarea" id="impDescricao" rows="2" maxlength="300" placeholder="Opcional"></textarea></div>' +
        '<div class="form-group"><label class="form-label" for="impArquivo">Arquivo .3mf (já fatiado no Bambu Studio)</label>' +
          '<input class="form-input" type="file" id="impArquivo" accept=".3mf">' +
          '<span class="form-hint" id="impArquivoStatus">O tempo e o filamento gasto são lidos automaticamente do arquivo.</span></div>' +
        '<div class="file-summary" id="impResumo" style="display:none;"></div>' +
        '<div class="form-group" style="margin-bottom:0;"><label class="form-label">Cor de cada filamento</label>' +
          '<div class="fil-inputs">' +
            [1, 2, 3, 4].map(function (n) {
              return '<div class="fil-inputs__col"><label class="form-hint" for="impFil' + n + '">Filamento ' + n + '</label>' +
                '<input class="form-input" type="text" id="impFil' + n + '" placeholder="-" maxlength="30"></div>';
            }).join('') +
          '</div>' +
          '<span class="form-hint">Digite a cor de cada filamento usado. Deixe em branco para nenhuma (-).</span></div>' +
      '</form></div>' +
      '<div class="modal__actions"><button type="button" class="btn btn-outline" id="impressaoCancelar">Cancelar</button>' +
        '<button type="submit" form="impressaoForm" class="btn btn-primary" id="impressaoSubmit" disabled style="opacity:.5; cursor:not-allowed;">Adicionar à fila</button></div>' +
    '</div></div>';
  document.body.appendChild(modal);
  renderizarIconesLucide();

  var overlay = document.getElementById('impressaoOverlay');
  var arquivoInput = document.getElementById('impArquivo');
  var arquivoStatus = document.getElementById('impArquivoStatus');
  var resumoEl = document.getElementById('impResumo');
  var submitBtn = document.getElementById('impressaoSubmit');
  var STATUS_PADRAO = arquivoStatus.textContent;

  var arquivoLido = null;        // dados extraídos do .3mf
  var arquivoSelecionado = null; // o File em si
  var enviando = false;

  function filInput(n) { return document.getElementById('impFil' + n); }

  function atualizarSubmit() {
    var ok = !!arquivoLido && !enviando;
    submitBtn.disabled = !ok;
    submitBtn.style.opacity = ok ? '' : '.5';
    submitBtn.style.cursor = ok ? '' : 'not-allowed';
  }

  // Mostra o que foi lido do arquivo; os nomes de cor digitados entram ao vivo
  function atualizarResumo() {
    if (!arquivoLido) { resumoEl.style.display = 'none'; resumoEl.innerHTML = ''; return; }

    var linhas = arquivoLido.filamentos.map(function (f) {
      var cor = filInput(f.slot).value.trim();
      var nome = [f.tipo, cor].filter(Boolean).join(' ');
      return '<div class="file-summary__fil"><span class="fil-dot" style="background:' + (f.hex || 'transparent') + ';"></span>' +
        '<span class="file-summary__slot">Filamento ' + f.slot + '</span>' + esc(nome) + ': <strong>' + fmtG(f.g) + '</strong></div>';
    }).join('');

    resumoEl.innerHTML =
      '<div class="file-summary__row"><span>Tempo de impressão</span><strong>' + fmtSeg(arquivoLido.tempoSeg) + '</strong></div>' +
      '<div class="file-summary__row"><span>Filamento total</span><strong>' + fmtG(arquivoLido.pesoG) + '</strong></div>' +
      '<div class="file-summary__fils">' + linhas + '</div>';
    resumoEl.style.display = '';
  }

  function limparArquivo() {
    arquivoLido = null;
    arquivoSelecionado = null;
    arquivoStatus.textContent = STATUS_PADRAO;
    arquivoStatus.style.color = '';
    atualizarResumo();
    atualizarSubmit();
  }

  arquivoInput.addEventListener('change', function () {
    limparArquivo();
    var file = arquivoInput.files && arquivoInput.files[0];
    if (!file) return;

    if (!/\.3mf$/i.test(file.name)) {
      arquivoStatus.textContent = 'Envie um arquivo .3mf.';
      arquivoStatus.style.color = 'var(--color-danger)';
      arquivoInput.value = '';
      return;
    }
    if (file.size > LIMITE_ARQUIVO) {
      arquivoStatus.textContent = 'Arquivo grande demais. O limite é 50 MB.';
      arquivoStatus.style.color = 'var(--color-danger)';
      arquivoInput.value = '';
      return;
    }

    arquivoStatus.textContent = 'Lendo arquivo...';
    lerArquivo3mf(file).then(function (dados) {
      if (arquivoInput.files[0] !== file) return; // o usuário trocou de arquivo no meio
      arquivoLido = dados;
      arquivoSelecionado = file;
      arquivoStatus.textContent = file.name;
      arquivoStatus.style.color = '';
      atualizarResumo();
      atualizarSubmit();
    }).catch(function (erro) {
      arquivoStatus.textContent = erro.message;
      arquivoStatus.style.color = 'var(--color-danger)';
      arquivoInput.value = '';
    });
  });

  [1, 2, 3, 4].forEach(function (n) { filInput(n).addEventListener('input', atualizarResumo); });

  function abrirModal() {
    overlay.classList.add('is-open');
    document.getElementById('impTitulo').focus();
  }
  function fecharModal() {
    if (enviando) return;
    overlay.classList.remove('is-open');
    document.getElementById('impressaoForm').reset();
    limparArquivo();
  }

  novaBtn.addEventListener('click', abrirModal);
  document.getElementById('impressaoClose').addEventListener('click', fecharModal);
  document.getElementById('impressaoCancelar').addEventListener('click', fecharModal);
  overlay.addEventListener('click', function (e) { if (e.target === overlay) fecharModal(); });

  function novoNomeArquivo() {
    var id = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now() + '-' + Math.random().toString(16).slice(2));
    return espacoId + '/' + id + '.3mf';
  }

  document.getElementById('impressaoForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var titulo = document.getElementById('impTitulo').value.trim();
    if (!titulo) return;
    if (!arquivoLido || !arquivoSelecionado) {
      showToast('Atenção', 'Selecione o arquivo .3mf.', 'error');
      return;
    }

    enviando = true;
    submitBtn.textContent = 'Enviando...';
    atualizarSubmit();

    var filamentos = arquivoLido.filamentos.map(function (f) {
      return { slot: f.slot, tipo: f.tipo, cor_hex: f.hex, nome: filInput(f.slot).value.trim() || null, g: f.g };
    });

    var caminho = novoNomeArquivo();
    var bucket = supabaseClient.storage.from('impressoes');
    var up = await bucket.upload(caminho, arquivoSelecionado, { contentType: 'application/octet-stream', upsert: false });

    if (up.error) {
      showToast('Erro', 'Não foi possível enviar o arquivo.', 'error');
    } else {
      var r = await supabaseClient.rpc('adicionar_impressao', {
        p_espaco_id: espacoId,
        p_titulo: titulo,
        p_descricao: document.getElementById('impDescricao').value.trim() || null,
        p_arquivo_path: caminho,
        p_arquivo_nome: arquivoSelecionado.name,
        p_filamentos: filamentos,
        p_peso: arquivoLido.pesoG,
        p_camada: arquivoLido.camadaMm,
        p_tempo_seg: arquivoLido.tempoSeg
      });

      if (r.error) {
        await bucket.remove([caminho]); // não deixa arquivo órfão
        showToast('Erro', esc(r.error.message), 'error');
      } else {
        enviando = false;
        showToast('Sucesso', 'Impressão adicionada à fila!', 'success');
        fecharModal();
        carregar();
      }
    }

    enviando = false;
    submitBtn.textContent = 'Adicionar à fila';
    atualizarSubmit();
  });

  /* ---------- Modal de confirmação ao concluir ---------- */
  var confirmEl = document.createElement('div');
  confirmEl.innerHTML =
    '<div class="modal-overlay" id="concluirOverlay"><div class="modal">' +
      '<div class="modal__head"><h3 class="modal__title">Concluir impressão</h3>' +
      '<button class="modal__close" type="button" id="concluirClose" aria-label="Fechar"><i data-lucide="x"></i></button></div>' +
      '<div class="modal__body"><p id="concluirMsg"></p></div>' +
      '<div class="modal__actions">' +
        '<button type="button" class="btn btn-outline" id="concluirCancelar">Cancelar</button>' +
        '<button type="button" class="btn btn-primary" id="concluirConfirmar">Confirmar</button>' +
      '</div></div></div>';
  document.body.appendChild(confirmEl);
  renderizarIconesLucide();

  var concluirOverlay = document.getElementById('concluirOverlay');
  var concluirResolver = null;

  function fecharConfirmacao(resultado) {
    concluirOverlay.classList.remove('is-open');
    if (concluirResolver) {
      concluirResolver(resultado);
      concluirResolver = null;
    }
  }

  // Devolve uma Promise<boolean>: true = Confirmar, false = Cancelar/fechar
  function confirmarConclusao(nomeModelo) {
    document.getElementById('concluirMsg').textContent =
      'Marcar "' + nomeModelo + '" como concluída? O progresso vai para 100%. A impressora só fica livre quando você enviar a impressão para o histórico.';
    concluirOverlay.classList.add('is-open');
    document.getElementById('concluirConfirmar').focus();
    return new Promise(function (resolve) { concluirResolver = resolve; });
  }

  document.getElementById('concluirConfirmar').addEventListener('click', function () { fecharConfirmacao(true); });
  document.getElementById('concluirCancelar').addEventListener('click', function () { fecharConfirmacao(false); });
  document.getElementById('concluirClose').addEventListener('click', function () { fecharConfirmacao(false); });
  concluirOverlay.addEventListener('click', function (e) { if (e.target === concluirOverlay) fecharConfirmacao(false); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && concluirOverlay.classList.contains('is-open')) fecharConfirmacao(false);
  });

  carregar();
});
