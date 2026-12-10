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
  const rows = un.map(u => { const s = mapa[u] || Array(12).fill(0); return { c:[esc(u), ...s.map(x => AC(x)), AC(sum(s))] }; });
  const tot = ar12(m => sum(un, u => (mapa[u]||[])[m-1] || 0));
  rows.push({ k:'b', c:['TOTAL', ...tot.map(x => AC(x)), AC(sum(tot))] });
  const cap = tema ? `${DSP.suf(v)} — ${ano}` : `${DSP.suf(v)} — ${ano}`;
  const tab = RT([_cap(cap, 14), ['UNIDADE', ...MC, 'TOTAL']], rows, 't-dsp mx');
  DSP.pg(tema ? tema.nome.toUpperCase() : 'DESPESAS POR UNIDADE', tab, rows);
};

/* ---------- RESUMO POR TEMA ---------- */
DSP.resumoTema = (v, a, P, M) => {
  const mes = _mesNome(M), temas = DSP.temas();
  for (const ano of [P, a]) {
    const totMes = totalBlocoMes(v, ano, M), totAc = totalBlocoAcum(v, ano, M);
    let sM = 0, sA = 0;
    const rows = temas.map(t => {
      const o = totaisTema(v, t, ano, M); sM += o.mes; sA += o.acum;
      return { c:[esc(t.nome), RS(o.mes), SH(o.mes, totMes), null, RS(o.acum), SH(o.acum, totAc)] };
    });
    rows.push({ k:'o', c:['OUTRAS DESPESAS', RS(totMes-sM), SH(totMes-sM, totMes), null, RS(totAc-sA), SH(totAc-sA, totAc)] });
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
  const anosGrafico = [P-1, P, a, a+1]; // 2023, 2024, 2025, 2026
  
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
  const nomes = DSP.ordem().filter(u => mapa.has(u));
  if (mapa.has('(sem de/para)')) nomes.push('(sem de/para)');
  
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
      { t:'Variação 2025/2026', cs:2 }
    ],
    [
      'Total', mes_, 
      'Total', mes_,
      'R$', '%'
    ]
  ];

  // Gera a tabela com a classe 't-dsp' (verde)
  const tab = RT(header, rows, 't-dsp');

  // Monta o gráfico (4 séries de anos, mês a mês)
  const ser = anosGrafico.map((ano, i) => ({
    n: String(ano),
    c: ['#5b9bd5', '#ed7d31', '#a5a5a5', '#ffc000'][i],
    v: ar12(m => sum(nomes, u => mapa.get(u).serieAno[ano][m-1] || 0))
  }));

  const chart = chartXL(MC, ser, `${tema.nome.toUpperCase()} - ${DSP.suf(v)}`, 'R$ ', { tabela: false });

  // Junta tabela e gráfico na mesma página
  const html = tab ? `<div class="blk wide">
    <div>${tab}</div>
    <div>${chart}</div>
  </div>` : '';

  DSP.pg(tema.nome.toUpperCase(), html, rows);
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