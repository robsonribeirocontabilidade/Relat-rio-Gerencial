/* =============================================================================
   desp_paginas.js — páginas de DESPESA no layout do modelo original
   ============================================================================= */
const DSP = {};

/* ---------- helpers ---------- */
DSP.suf    = v => v==='ft01' ? 'RECURSO PRÓPRIO' : v==='outras' ? 'OUTRAS FONTES' : 'CONSOLIDADO';
DSP.fontes = v => v==='consolidado' ? null : fontesDaVisao(v);
DSP.ordem  = () => (CTX.cfg.despesa.unidades||[]).map(u => u.apelido);
DSP.ap = r => {
  if (DSP._cfg !== CTX.cfg) {
    DSP._cfg = CTX.cfg; DSP._mapa = new Map();
    for (const u of (CTX.cfg.despesa.unidades||[]))
      for (const n of (u.nomes_no_sistema||[])) DSP._mapa.set(norm(typeof n === 'string' ? n : n.nome), u.apelido);
  }
  return DSP._mapa.get(norm(r.unidade)) || '(sem de/para)';
};
DSP.temas = () => (CTX.cfg.despesa.temas||[]).filter(t =>
  !['valor_fixo','residual','total','reservado_zero'].includes(t.tipo) && t.filtro && t.filtro.length);
DSP.casa = (r, t) => aplicaFiltro(r, t.filtro) && !(t.excluir && t.excluir.some(n => {
  const x = CTX.cfg.despesa.temas.find(y => y.nome === n);
  return x && aplicaFiltro(r, x.filtro);
}));

/* página padrão: título preto no topo (como o modelo) + conteúdo */
DSP.pg = (titulo, html, rows) => PG('', `<div class="lt-h">${titulo}</div>${html}`, { cab:false, rows });
const _mesNome = M => MESES[M-1].toUpperCase();
const _cap = (t, cs) => [{ t, cs, cls:'cap' }];

/* ---------- MATRIZ (unidades × meses) — também serve para "por tema" ---------- */
DSP.matriz = (v, ano, tema) => {
  const f = DSP.fontes(v), mapa = {};
  for (const p of periodos('desp')) {
    if (p.ano !== ano) continue;
    for (const r of p.dados) {
      if (f && r.fonte!=null && !f.includes(r.fonte)) continue;
      if (tema && !DSP.casa(r, tema)) continue;
      const u = DSP.ap(r);
      (mapa[u] = mapa[u] || Array(12).fill(0))[p.mes-1] += (r.liquidado||0);
    }
  }
  return mapa;
};

DSP.matrizPg = (v, ano, tema) => {
  const mapa = DSP.matriz(v, ano, tema);
  const un = [...DSP.ordem()];
  if (mapa['(sem de/para)'] && mapa['(sem de/para)'].some(x => x)) un.push('(sem de/para)');
  
  // Valores como texto simples (sem o "contábil" flex), para alinhar à direita sem estourar a célula
  const num = x => Math.abs(x||0) < 0.005 ? '-' : nf(ST.arr ? Math.round(x) : x, ST.arr ? 0 : 2);
  const series = un.map(u => mapa[u] || Array(12).fill(0));
  const tot = ar12(m => sum(series, s => s[m-1]));
  const linhas = [...series, tot].map(s => [...s.map(num), num(sum(s))]);
  const rows = [...un.map(esc), 'TOTAL'].map((nome, i) => ({ k: i === un.length ? 'b' : '', c:[nome, ...linhas[i]] }));

  // Fonte calculada pelo maior número, para garantir que caiba na coluna (largura útil: 269mm)
  const LARG = 269, COL = { nome:12, mes:6.6, total:8.8 };           // % da tabela
  const em = t => [...t].reduce((s,c) => s + (c==='.' || c===',' ? .278 : c==='-' ? .333 : .556), 0);
  const cabe = (textos, pct) => (LARG*pct/100 - 1.8) / (Math.max(...textos.map(em)) * 0.3528);   // em pt
  const fonte = Math.min(7,
    cabe(linhas.flatMap(l => l.slice(0,12)), COL.mes),
    cabe(linhas.map(l => l[12]), COL.total));

  const css = `<style>
    .rt.t-dsp.mtz{table-layout:fixed;width:100%;min-width:0}
    .rt.t-dsp.mtz td,.rt.t-dsp.mtz th{padding:1px 2px}
    .rt.t-dsp.mtz td{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
    .rt.t-dsp.mtz td:first-child{text-align:left;white-space:normal;line-height:1.1}
  </style>`;
  const cols = `<colgroup><col style="width:${COL.nome}%">${`<col style="width:${COL.mes}%">`.repeat(12)}<col style="width:${COL.total}%"></colgroup>`;
  const tab = RT([_cap(`${DSP.suf(v)} — ${ano}`, 14), ['UNIDADE', ...MC, 'TOTAL']], rows, 't-dsp mtz')
    .replace(/^<table([^>]*)>/, `<table$1 style="font-size:${fonte.toFixed(2)}pt">${cols}`);

  DSP.pg(tema ? tema.nome.toUpperCase() : 'DESPESAS POR UNIDADE', tab ? css + tab : '', rows);
};

/* ---------- CLASSIFICAÇÃO REGISTRO A REGISTRO (base do residual e da auditoria) ----------
   Cada registro do balancete, já filtrado pelas fontes da VISÃO (ft01 / outras / consolidado),
   é testado contra todos os temas:
     - 0 temas  -> "sem tema" = residual REAL (OUTRAS DESPESAS)
     - 1 tema   -> entra só nesse tema
     - 2+ temas -> SOBREPOSIÇÃO: o valor é somado em cada tema e aparece várias vezes
   Total = sem tema + soma dos temas - excesso de sobreposição. Se o excesso for > 0, a subtração
   (total - soma dos temas) fica menor que o residual real e pode até ficar negativa. */
DSP.classifica = (v, ano, M) => {
  const f = DSP.fontes(v), temas = DSP.temas();
  const z = () => ({ mes:0, acum:0, n:0 });
  const add = (o, val, mes) => { o.acum += val; o.n++; if (mes === M) o.mes += val; };
  const R = { total:z(), semTema:z(), excesso:z(), neg:z(), fonteNula:z(),
              porTema:new Map(temas.map(t => [t.nome, Object.assign(z(), { so:0, comp:0 })])),
              combos:new Map(), semTemaDet:new Map() };
  for (const p of periodos('desp')) {
    if (p.ano !== ano || p.mes > M) continue;
    for (const r of p.dados) {
      if (f && r.fonte != null && !f.includes(r.fonte)) continue;
      const val = r.liquidado || 0;
      if (Math.abs(val) < 0.005) continue;
      add(R.total, val, p.mes);
      if (val < 0) add(R.neg, val, p.mes);
      if (r.fonte == null) add(R.fonteNula, val, p.mes);
      const hit = temas.filter(t => DSP.casa(r, t));
      if (!hit.length) {
        add(R.semTema, val, p.mes);
        const k = `${r.elemento}|${r.subelemento}|${r.fonte}`;
        if (!R.semTemaDet.has(k)) R.semTemaDet.set(k, Object.assign(z(), { el:r.elemento, sub:r.subelemento, fonte:r.fonte,
          rot:r.descricao || r.nome_elemento || r.elemento_nome || r.natureza || '' }));
        add(R.semTemaDet.get(k), val, p.mes);
        continue;
      }
      for (const t of hit) {
        const o = R.porTema.get(t.nome); add(o, val, p.mes);
        if (hit.length === 1) o.so += val; else o.comp += val;
      }
      if (hit.length > 1) {
        const ex = val * (hit.length - 1);
        R.excesso.acum += ex; R.excesso.n++; if (p.mes === M) R.excesso.mes += ex;
        const k = hit.map(t => t.nome).sort().join(' + ');
        if (!R.combos.has(k)) R.combos.set(k, Object.assign(z(), { exMes:0, exAcum:0 }));
        const c = R.combos.get(k); add(c, val, p.mes); c.exAcum += ex; if (p.mes === M) c.exMes += ex;
      }
    }
  }
  return R;
};

/* ---------- RESUMO POR TEMA ---------- */
/* OUTRAS DESPESAS = registros que não caíram em nenhum tema, dentro das fontes da visão.
   Se houver sobreposição, uma linha própria "(−) SOBREPOSIÇÃO ENTRE TEMAS" mostra o excesso e o TOTAL fecha. */
DSP.resumoTema = (v, a, P, M) => {
  const mes = _mesNome(M), temas = DSP.temas();
  for (const ano of [P, a]) {
    const c = DSP.classifica(v, ano, M), totMes = c.total.mes, totAc = c.total.acum;
    const rows = temas.map(t => {
      const o = c.porTema.get(t.nome);
      return { c:[esc(t.nome), RS(o.mes), SH(o.mes, totMes), null, RS(o.acum), SH(o.acum, totAc)] };
    });
    rows.push({ k:'o', c:['OUTRAS DESPESAS', RS(c.semTema.mes), SH(c.semTema.mes, totMes), null, RS(c.semTema.acum), SH(c.semTema.acum, totAc)] });
    if (Math.abs(c.excesso.acum) > 0.005 || Math.abs(c.excesso.mes) > 0.005)
      rows.push({ k:'o', c:['(−) SOBREPOSIÇÃO ENTRE TEMAS', RS(-c.excesso.mes), SH(-c.excesso.mes, totMes), null, RS(-c.excesso.acum), SH(-c.excesso.acum, totAc)] });
    rows.push({ k:'b', c:['TOTAL', RS(totMes), SH(totMes, totMes), null, RS(totAc), SH(totAc, totAc)] });
    const tab = RT([_cap(`RESUMO POR TEMA — ${DSP.suf(v)} — ${ano}`, 6), ['DESPESA', `${mes}/${ano}`, '%', null, 'ACUMULADO', '%']], rows, 't-dsp');
    DSP.pg('RESUMO POR TEMA', tab, rows);
  }
};

/* ---------- RESUMO POR SECRETARIA ---------- */
DSP.linhasSec = (mapa, ordem, fn) => {
  const rows = ordem.filter(u => mapa.has(u)).map(u => fn(u, mapa.get(u)));
  if (mapa.has('(sem de/para)')) rows.push(fn('(sem de/para)', mapa.get('(sem de/para)')));
  return rows;
};
DSP.resumoSec = (v, a, P, M) => {
  const mes = _mesNome(M), totMes = totalBlocoMes(v, a, M), totAc = totalBlocoAcum(v, a, M);
  const rows = DSP.linhasSec(totaisSecretaria(v, a, M), DSP.ordem(), (u, o) =>
    ({ c:[esc(u), RS(o.mes), SH(o.mes, totMes), null, RS(o.acum), SH(o.acum, totAc)] }));
  rows.push({ k:'b', c:['TOTAL', RS(totMes), SH(totMes, totMes), null, RS(totAc), SH(totAc, totAc)] });
  const tab = RT([_cap(`RESUMO POR SECRETARIA — ${DSP.suf(v)} — ${a}`, 6), ['SECRETARIA', `${mes}/${a}`, '%', null, 'ACUMULADO', '%']], rows, 't-dsp');
  DSP.pg('RESUMO POR SECRETARIA', tab, rows);
};

/* ---------- COMPARATIVO POR SECRETARIA (tabela + gráfico) ---------- */
DSP.comparativoSec = (v, a, P, M) => {
  const mes = _mesNome(M);
  const mPT = totaisSecretaria(v, P, 12), mPP = totaisSecretaria(v, P, M), mA = totaisSecretaria(v, a, M);
  const nomes = DSP.ordem().filter(u => mPT.has(u) || mA.has(u));
  ['(sem de/para)'].forEach(u => { if (mPT.has(u) || mA.has(u)) nomes.push(u); });
  const g = (m, u) => (m.get(u) || { acum:0 }).acum;
  const rows = nomes.map(u => ({ c:[esc(u), RS(g(mPT,u)), RS(g(mPP,u)), RS(g(mA,u)), RS(g(mA,u)-g(mPP,u)), PC(g(mPP,u), g(mA,u))] }));
  const tT = totalBlocoAcum(v, P, 12), tP = totalBlocoAcum(v, P, M), tA = totalBlocoAcum(v, a, M);
  rows.push({ k:'b', c:['TOTAL', RS(tT), RS(tP), RS(tA), RS(tA-tP), PC(tP, tA)] });
  const tab = RT([_cap(`DESPESAS DAS SECRETARIAS — ${DSP.suf(v)} — ACUMULADO ATÉ ${mes}/${a}`, 6),
    ['SECRETARIA', `${P} Total`, `${P} Proporcional`, `${a} Proporcional`, 'Diferença R$', 'Variação']], rows, 't-dsp sec');
  const chart = chartHorizontal(nomes, [
    { n:`${P} Proporcional`, v:nomes.map(u => g(mPP,u)), c:'#5b9bd5' },
    { n:`${a} Proporcional`, v:nomes.map(u => g(mA,u)),  c:'#ed7d31' }
  ]);
  DSP.pg('COMPARATIVO POR SECRETARIA', tab ? `<div class="blk wide"><div>${tab}</div><div>${chart}</div></div>` : '', rows);
};

/* =========================================================================
   TEMA × UNIDADE (Tabela compacta + Gráfico de 4 anos)
   Formato exigido: Colunas Total e Mês Atual, Gráfico com 4 anos.
   ========================================================================= */
DSP.temaUnidade = (v, tema, a, P, M) => {
  const f = DSP.fontes(v);
  const mapa = new Map();
  const anosGrafico = [a-3, a-2, P, a]; // ex.: 2023, 2024, 2025, 2026
  
  const get = u => { 
    if (!mapa.has(u)) {
      const dados = { tot: {}, mesAtual: {}, serieAno: {} };
      anosGrafico.forEach(ano => {
        dados.tot[ano] = 0;
        dados.mesAtual[ano] = 0;
        dados.serieAno[ano] = Array(12).fill(0);
      });
      mapa.set(u, dados); 
    } 
    return mapa.get(u); 
  };

  // Coleta os dados
  for (const p of periodos('desp')) {
    if (!anosGrafico.includes(p.ano)) continue;
    // Se for do ano vigente ou posterior, respeita o corte do mês M
    if (p.ano >= a && p.mes > M) continue;

    for (const r of p.dados) {
      if (f && r.fonte!=null && !f.includes(r.fonte)) continue;
      if (!DSP.casa(r, tema)) continue;
      
      const val = r.liquidado || 0;
      if (Math.abs(val) <= 0.004) continue;

      const u = DSP.ap(r);
      const o = get(u);
      
      o.tot[p.ano] += val;
      if (p.mes === M) o.mesAtual[p.ano] += val;
      o.serieAno[p.ano][p.mes - 1] += val;
    }
  }

  // Filtra apenas as unidades que têm dados (para não gerar linhas vazias)
  const todas = DSP.ordem().filter(u => mapa.has(u));
  if (mapa.has('(sem de/para)')) todas.push('(sem de/para)');
  // Na tabela entram só as unidades com valor nos dois anos comparados (evita linhas zeradas)
  const nomes = todas.filter(u => mapa.get(u).tot[P] || mapa.get(u).tot[a]);
  
  if (!nomes.length) return; // Não gera a página se não houver dados

  const mes_ = MESES[M-1]; // Ex: "Out"

  // Monta as linhas da tabela (formato do print)
  const rows = nomes.map(u => {
    const o = mapa.get(u);
    return { c: [
      esc(u), 
      RS(o.tot[P]), RS(o.mesAtual[P]), 
      RS(o.tot[a]), RS(o.mesAtual[a]),
      RS(o.mesAtual[a] - o.mesAtual[P]), 
      PC(o.mesAtual[P], o.mesAtual[a])
    ]};
  });

  // Linha de total
  const T = { tot: {}, mesAtual: {} };
  anosGrafico.forEach(ano => { T.tot[ano] = 0; T.mesAtual[ano] = 0; });
  mapa.forEach(o => {
    T.tot[P] += o.tot[P] || 0; T.mesAtual[P] += o.mesAtual[P] || 0;
    T.tot[a] += o.tot[a] || 0; T.mesAtual[a] += o.mesAtual[a] || 0;
  });
  rows.push({ k:'b', c: [
    'TOTAL', 
    RS(T.tot[P]), RS(T.mesAtual[P]), 
    RS(T.tot[a]), RS(T.mesAtual[a]),
    RS(T.mesAtual[a] - T.mesAtual[P]), 
    PC(T.mesAtual[P], T.mesAtual[a])
  ]});

  // Cabeçalho da tabela com agrupamento de colunas
  const header = [
    [
      { t:'UNIDADE', rs:3, cls:'cap' },
      { t:`${tema.nome.toUpperCase()} - ${DSP.suf(v)}`, cs:6, cls:'cap' }
    ],
    [
      { t:String(P), cs:2 },
      { t:String(a), cs:2 },
      { t:`Variação ${P}/${a}`, cs:2 }
    ],
    [
      'Total', mes_, 
      'Total', mes_,
      'R$', '%'
    ]
  ];

  // Gera a tabela com a classe 't-dsp' (verde)
  const tab = RT(header, rows, 't-dsp full');
  if (!tab) return;

  // Monta o gráfico (4 séries de anos, mês a mês)
  const ser = anosGrafico.map((ano, i) => ({
    n: String(ano),
    c: ['#5b9bd5', '#ed7d31', '#a5a5a5', '#ffc000'][i],
    v: ar12(m => sum(todas, u => mapa.get(u).serieAno[ano][m-1] || 0))
  }));

  // Layout vertical: tabela em largura total e gráfico ocupando a altura que sobrar (medidas em mm)
  const LARG = 269, AREA = 160, VAO = 4, MIN_GRAF = 65, MAX_GRAF = 115;
  const altTab = 15 + rows.length * 4.2;              // cabeçalho + linhas
  const sobra = AREA - altTab - VAO;
  const junto = sobra >= MIN_GRAF;                    // senão, o gráfico vai para a página seguinte
  const altGraf = junto ? Math.min(sobra, MAX_GRAF) : 140;
  const chart = chartXL(MC, ser, `${tema.nome.toUpperCase()} - ${DSP.suf(v)}`, 'R$ ',
    { w:1000, h:Math.round(altGraf * 1000 / LARG) });
  const graf = `<div style="margin-top:${VAO}mm">${chart}</div>`;

  const titulo = tema.nome.toUpperCase();
  if (junto) DSP.pg(titulo, tab + graf, rows);
  else {
    DSP.pg(titulo, tab, rows);
    if (chart) DSP.pg(titulo, graf, rows);
  }
};

/* ---------- TOTAL DE GASTOS (ou GASTOS POR TEMA): recurso próprio e outras fontes na mesma página ---------- */
DSP.totalGastos = (visoes, a, P, M, tema) => {
  const mes_ = (v, ano, m) => tema ? totaisTema(v, tema, ano, m).mes : totalBlocoMes(v, ano, m);
  const acum_ = (v, ano, M2) => { let s = 0; for (let m = 1; m <= M2; m++) s += mes_(v, ano, m); return s; };
  const bloco = v => {
    const nome = DSP.suf(v), tit = tema ? `${tema.nome.toUpperCase()} - ${nome}` : `DESPESAS TOTAIS - ${nome}`, rows = []; let subP = 0, subA = 0;
    const sP = ar12(m => mes_(v, P, m)), sA = ar12(m => m<=M ? mes_(v, a, m) : 0);
    for (let m = 1; m <= 12; m++) {
      const vP = sP[m-1], vA = sA[m-1];
      if (m <= M) { subP += vP; subA += vA; }
      rows.push({ c:[MC[m-1], RS(vP), m<=M ? RS(vA) : RS(0), m<=M && vP>0 ? PC(vP,vA) : ''] });
    }
    rows.push({ k:'s', c:[`Subtotal (acumulado até o mês de ${MESES[M-1].toLowerCase()}/${a})`, RS(subP), RS(subA), PC(subP,subA)] });
    const totP = sum(sP), den = totalBlocoAcum('consolidado',a,M);
    rows.push({ k:'s', c:[tema ? 'Total (ano anterior completo)' : 'Total (percentual da despesa)', RS(totP), RS(subA), tema ? PC(totP, subA) : SH(subA,den)] });
    const tab = RT([[{ t:tit, cs:4 }], ['', String(P), String(a), 'Variação']], rows, 't-dsp ctr');
    const ser = v==='ft01'
      ? [{ n:String(P), g:['#1a5d56','#3a9086'], v:sP }, { n:String(a), g:['#fcd5b8','#f4a77b'], v:sA }]
      : [{ n:String(P), c:'#5b9bd5', v:sP }, { n:String(a), c:'#ed7d31', v:sA }];
    return tab ? `<div class="blk"><div>${tab}</div><div>${chartXL(MC, ser, tit, 'R$ ', { tabela:true })}</div></div>` : '';
  };
  const cab = tema ? `GASTOS COM ${tema.nome.toUpperCase()}` : 'TOTAL DE GASTOS';
  const juntas = visoes.filter(v => v !== 'consolidado'), html = juntas.map(bloco).join('');
  if (html) PG('', `<div class="lt-h">${cab}</div>${html}${!tema && juntas.includes('ft01') ? '<div class="lt-cap">RECURSO PRÓPRIO (FONTE 01)</div>' : ''}`, { cab:false });
  if (visoes.includes('consolidado')) {
    const h = bloco('consolidado');
    if (h) PG('', `<div class="lt-h">${cab}</div>${h}`, { cab:false });
  }
};

/* ---------- Verifica se há dados para um tema/visão em qualquer unidade ---------- */
DSP.temDadosTemaVisao = (tema, v, P, a, M) => {
  const f = DSP.fontes(v);
  let tem = false;
  for (const p of periodos('desp')) {
    if (p.ano !== P && p.ano !== a) continue;
    if (p.ano === a && p.mes > M) continue;
    for (const r of p.dados) {
      if (f && r.fonte!=null && !f.includes(r.fonte)) continue;
      if (!DSP.casa(r, tema)) continue;
      if (Math.abs(r.liquidado || 0) > 0.004) {
        tem = true;
        break;
      }
    }
    if (tem) break;
  }
  return tem;
};

/* =========================================================================
   AUDITORIA DO RESIDUAL — por que "OUTRAS DESPESAS" dá o valor que dá
   Usa a mesma regra do Resumo por Tema (DSP.classifica), por visão e por ano.
   ========================================================================= */
DSP.auditoriaResiduo = (v, a, P, M) => {
  const mes = _mesNome(M), TOP = 40;
  for (const ano of [P, a]) {
    const c = DSP.classifica(v, ano, M), suf = `${DSP.suf(v)} — ${ano}`;
    const somaT = k => { let s = 0; c.porTema.forEach(o => s += o[k]); return s; };
    const sTM = somaT('mes'), sTA = somaT('acum');
    const subM = c.total.mes - sTM, subA = c.total.acum - sTA;
    const realM = c.semTema.mes, realA = c.semTema.acum;
    const n = x => nf(x, 0);

    /* 1) RECONCILIAÇÃO */
    const r1 = [
      { c:['Total da despesa liquidada na visão', n(c.total.n), RS(c.total.mes), RS(c.total.acum)] },
      { c:['(−) Soma dos temas (como no Resumo por Tema)', '', RS(sTM), RS(sTA)] },
      { k:'b', c:['= Resíduo por subtração (total − temas)', '', RS(subM), RS(subA)] },
      { c:['', '', '', ''] },
      { c:['Registros que não casam com nenhum tema (resíduo REAL)', n(c.semTema.n), RS(realM), RS(realA)] },
      { c:['(−) Valor contado em mais de um tema (sobreposição)', n(c.excesso.n), RS(-c.excesso.mes), RS(-c.excesso.acum)] },
      { k:'b', c:['= Resíduo por subtração (decomposto)', '', RS(realM - c.excesso.mes), RS(realA - c.excesso.acum)] },
      { c:['Conferência (deve ser zero)', '', RS(subM - (realM - c.excesso.mes)), RS(subA - (realA - c.excesso.acum))] },
      { c:['', '', '', ''] },
      { c:['Informativo: registros com valor negativo (estornos/anulações)', n(c.neg.n), RS(c.neg.mes), RS(c.neg.acum)] },
      { c:['Informativo: registros com fonte vazia (entram em todas as visões)', n(c.fonteNula.n), RS(c.fonteNula.mes), RS(c.fonteNula.acum)] }
    ];
    let diag;
    if (c.excesso.acum > 0.005 && subA < 0 && realA >= 0)
      diag = `Causa: <b>sobreposição entre temas</b>. O resíduo real é ${RS(realA)}, mas ${RS(c.excesso.acum)} foram contados em mais de um tema. Veja a tabela "Sobreposições".`;
    else if (realA < 0)
      diag = `O resíduo real (registros sem tema) é negativo: há estornos/anulações sem tema. Veja "Registros sem tema".`;
    else if (c.excesso.acum > 0.005)
      diag = `Há sobreposição de ${RS(c.excesso.acum)} entre temas; o resíduo por subtração fica subestimado.`;
    else diag = 'Sem sobreposição entre temas: o resíduo por subtração é igual ao resíduo real.';
    const t1 = RT([_cap(`AUDITORIA DO RESÍDUO — ${suf} — ACUMULADO ATÉ ${mes}`, 4), ['COMPOSIÇÃO', 'REGISTROS', `${mes}/${ano}`, 'ACUMULADO']], r1, 't-dsp');
    DSP.pg('AUDITORIA DO RESÍDUO', `<div class="lt-cap">${diag}</div>` + t1, r1);

    /* 2) TEMAS */
    const r2 = [...c.porTema].map(([nome, o]) => ({ c:[esc(nome), n(o.n), RS(o.mes), RS(o.acum), RS(o.so), RS(o.comp)] }));
    r2.push({ k:'b', c:['SOMA DOS TEMAS', n(sum([...c.porTema.values()], o => o.n)), RS(sTM), RS(sTA), RS(somaT('so')), RS(somaT('comp'))] });
    const t2 = RT([_cap(`VALORES POR TEMA — ${suf}`, 6), ['TEMA', 'REGISTROS', `${mes}/${ano}`, 'ACUMULADO', 'SÓ NESTE TEMA', 'COMPARTILHADO']], r2, 't-dsp');
    DSP.pg('AUDITORIA DO RESÍDUO — TEMAS', t2, r2);

    /* 3) SOBREPOSIÇÕES */
    const lista = [...c.combos].sort((x, y) => Math.abs(y[1].exAcum) - Math.abs(x[1].exAcum));
    const r3 = lista.slice(0, TOP).map(([k, o]) => ({ c:[esc(k), n(o.n), RS(o.mes), RS(o.acum), RS(o.exAcum)] }));
    if (lista.length > TOP) r3.push({ k:'o', c:[`demais ${lista.length - TOP} combinações`, '', '', '', RS(sum(lista.slice(TOP), x => x[1].exAcum))] });
    if (!r3.length) r3.push({ c:['Nenhuma sobreposição encontrada', '', '', '', ''] });
    else r3.push({ k:'b', c:['TOTAL EXCEDENTE', n(c.excesso.n), '', '', RS(c.excesso.acum)] });
    const t3 = RT([_cap(`SOBREPOSIÇÕES ENTRE TEMAS — ${suf}`, 5), ['TEMAS QUE DISPUTAM O MESMO REGISTRO', 'REGISTROS', `${mes}/${ano}`, 'ACUMULADO', 'CONTADO A MAIS']], r3, 't-dsp');
    DSP.pg('AUDITORIA DO RESÍDUO — SOBREPOSIÇÕES', t3, r3);

    /* 4) REGISTROS SEM TEMA */
    const det = [...c.semTemaDet.values()].sort((x, y) => Math.abs(y.acum) - Math.abs(x.acum));
    const r4 = det.slice(0, TOP).map(o => ({ c:[`${o.el ?? ''}.${o.sub ?? ''}`, esc(String(o.rot || '')), o.fonte ?? '', n(o.n), RS(o.mes), RS(o.acum)] }));
    if (det.length > TOP) r4.push({ k:'o', c:[`demais ${det.length - TOP} linhas`, '', '', '', '', RS(sum(det.slice(TOP), x => x.acum))] });
    r4.push({ k:'b', c:['TOTAL SEM TEMA', '', '', n(c.semTema.n), RS(realM), RS(realA)] });
    const t4 = RT([_cap(`REGISTROS SEM TEMA (RESÍDUO REAL) — ${suf}`, 6), ['ELEMENTO.SUB', 'DESCRIÇÃO', 'FONTE', 'REGISTROS', `${mes}/${ano}`, 'ACUMULADO']], r4, 't-dsp');
    DSP.pg('AUDITORIA DO RESÍDUO — SEM TEMA', t4, r4);
  }
};
