/* =============================================================================
   rec_paginas.js — páginas de RECEITAS no layout do modelo original
   (resumo, % variação, receitas mensais, comparativos e rosca).
   Usado por rec.html, rec_resumo.html, rec_variacao.html, rec_mensal.html,
   rec_comparativo.html e rec_donut.html. Depende de comum.js.
   v12: rec_mensal — quadro "Variação do período" e linha "Variação mensal" passam a usar o TOTAL consolidado na visão consolidada (antes usavam só a receita própria); inclui linha TOTAL RECEITAS.
   v11: Resumo e % Variação agora têm a mesma régua de coluna (via CSS em comum.js)
   e o Resumo inclui as linhas de totais para igualar a altura com o Variação.
   ============================================================================= */
const BASE_BRUTA = true;   // % do resumo e "Total receitas" sobre a receita BRUTA (antes das deduções), como no modelo. false = usa o total líquido.
const REC = {};
/* Zoom único para Resumo e % Variação: depende só do nº de rubricas (mesma conta nos dois),
   estimando a altura do Resumo (a mais alta) para caber na página. Ajuste 700 (altura útil, px) se necessário. */
REC.zoom = n => Math.max(0.6, Math.min(1, 700 / (25*(n+1) + 359)));
REC.wrap = (titulo, tab, n) => `<div class="wrap-fit fill" style="zoom:${REC.zoom(n).toFixed(3)}"><div class="lt-bar">${titulo}</div>${tab}</div>`;
const _z = () => Array(12).fill(0);
REC.suf = v => v==='ft01' ? ' - RECURSO PRÓPRIO' : v==='outras' ? ' - OUTRAS FONTES' : '';
REC.nomes = k => { const L = ((CTX.cfg.receita.relatorios_layout||{})[k]) || {}; return L.rubricas || (CTX.cfg.receita.rubricas||[]).filter(r=>!r.tipo).map(r=>r.nome); };
REC.calc = (v, campo) => { const R = calcularReceita(v, campo||'mes'), item = {}; for (const it of R.itens) item[it.nome] = it; return { R, item }; };
/* REMANESCENTE ("OUTRAS RECEITAS"): tudo o que NÃO aparece em linha própria na página = total do grupo − soma das linhas exibidas.
   Assim a tabela sempre fecha com o total, mesmo que existam rubricas cadastradas que não estão na lista da página. */
REC.resto = (R, nomes) => {
  const out = {};
  for (const ano of Object.keys(R.totalBloco)) {
    out[ano] = R.totalBloco[ano].slice();
    for (const it of R.itens) if (nomes.includes(it.nome)) for (let m = 0; m < 12; m++) out[ano][m] -= it.series[ano][m];
  }
  return out;
};
REC.ser = (item, n, a, P) => item[n] ? item[n].series : { [P]:_z(), [a]:_z() };
REC.vr = (x, y) => !x ? '0,00%' : nf((y/x - 1)*100, 2) + '%';      // (atual ÷ anterior − 1), como no modelo
REC.mensalPrev = (cum, M) => ar12(m => m > M ? null : (cum[m-1]||0) - (m>1 ? (cum[m-2]||0) : 0));   // previsto acumulado → previsto do mês

/* totais: própria (fonte 1), outras fontes, deduções (todas as rubricas redutoras) e total das receitas */
REC.totais = (v, M) => {
  const Rf = calcularReceita('ft01','mes'), Ro = calcularReceita('outras','mes'), Rc = calcularReceita('consolidado','mes');
  const redutoras = Rc.itens.filter(i => i.sinal === -1);   // todas as rubricas marcadas como "Subtrair (−)"
  const g = (S, y, ac) => ac ? somaAcum(S, y, M) : somaMes(S, y, M);
  const d = (y, ac) => redutoras.reduce((t, i) => t + g(i.series, y, ac), 0);
  /* Receita sem as rubricas redutoras do próprio grupo: assim Próprio + Outras + Deduções não conta a dedução duas vezes. */
  const bruta = (R, y, ac) => g(R.totalBloco, y, ac) - R.itens.filter(i => i.sinal === -1).reduce((t, i) => t + g(i.series, y, ac), 0);
  const prop = (y,ac) => bruta(Rf, y, ac), outr = (y,ac) => bruta(Ro, y, ac);
  return {
    prop, outr, ded: d,
    /* "Total receitas" = Total rec. próprio + Total outras fontes + Deduções (exatamente as linhas acima dele) */
    tot : (y,ac) => prop(y,ac) + outr(y,ac) + d(y,ac),
    /* base dos percentuais (% da receita) — inalterada */
    base: (y,ac) => { const R = v==='ft01' ? Rf : v==='outras' ? Ro : Rc, b = g(R.totalBloco, y, ac); return (BASE_BRUTA && v==='consolidado') ? b - d(y,ac) : b; }
  };
};

/* ---------- RESUMO ---------- */
REC.resumo = (v, a, P, M) => {
  const mesNome = MESES[M-1].toUpperCase(), { R, item } = REC.calc(v), nomes = REC.nomes('resumo_mensal'), T = REC.totais(v, M);
  const noMes = (n,y) => somaMes(REC.ser(item,n,a,P), y, M), ac = (n,y) => somaAcum(REC.ser(item,n,a,P), y, M);
  const bM = T.base(a,false), bP = T.base(P,true), bA = T.base(a,true);
  const rows = nomes.map(n => ({ c:[esc(n), AC(noMes(n,a)), SH(noMes(n,a),bM), null, AC(ac(n,P)), SH(ac(n,P),bP), null, AC(ac(n,a)), SH(ac(n,a),bA)] }));
  const RS = REC.resto(R, nomes), om = y => somaMes(RS,y,M), oa = y => somaAcum(RS,y,M);
  if (Math.abs(om(a)) + Math.abs(oa(a)) + Math.abs(oa(P)) > 0.005)
    rows.push({ c:['OUTRAS RECEITAS', AC(om(a)), SH(om(a),bM), null, AC(oa(P)), SH(oa(P),bP), null, AC(oa(a)), SH(oa(a),bA)] });
  const vazio = Array(6).fill(null), sp = { k:'sp', c:Array(9).fill(null) };
  const bloco = y => [
    { k:'hi', c:['', mesNome, 'ACUMULADO', ...vazio] },
    { k:'tl', c:[`Total rec. próprio ${y}`,  AC(T.prop(y,false)), AC(T.prop(y,true)), ...vazio] },
    { k:'tl', c:[`Total outras fontes ${y}`, AC(T.outr(y,false)), AC(T.outr(y,true)), ...vazio] },
    { k:'tl', c:[`Deduções ${y}`,       AC(T.ded(y,false)),  AC(T.ded(y,true)),  ...vazio] },
    { k:'tl', c:[`Total receitas ${y}`,       AC(T.tot(y,false)),  AC(T.tot(y,true)),  ...vazio] }
  ];
  const todas = [...rows, sp, ...bloco(P), sp, ...bloco(a)];
  const tab = RT(['', `${mesNome}<br>${a}`, '% RECEITA<br>DO MÊS', null, `ACUMULADO<br>${P}`, '% RECEITA<br>TOTAL', null, `ACUMULADO<br>${a}`, '% RECEITA<br>TOTAL'], todas, 't-rec fill');
  PG('', REC.wrap(`RESUMO - ${mesNome}${REC.suf(v)}`, tab, nomes.length), { cab:false, rows:rows, zfix:true });
};

/* ---------- % VARIAÇÃO ----------
   [CORRIGIDO] Usa o MESMO preset do Resumo ('t-rec') e inclui, ao final, as
   mesmas quatro linhas de totais (Total próprio / Total outras / Deduções /
   Total receitas) que existem no Resumo. Assim as duas tabelas ficam com a
   mesma largura de coluna e altura visual equivalente. */
REC.variacao = (v, a, P, M) => {
  const mesNome = MESES[M-1].toUpperCase(), { R, item } = REC.calc(v), nomes = REC.nomes('resumo_mensal'), T = REC.totais(v, M);
  const ac = (n,y) => somaAcum(REC.ser(item,n,a,P), y, M);
  const rows = nomes.map(n => ({ c:[esc(n), AC(ac(n,P)), AC(ac(n,a)), REC.vr(ac(n,P), ac(n,a))] }));
  const RS = REC.resto(R, nomes), om = y => somaAcum(RS,y,M);
  if (Math.abs(om(a)) + Math.abs(om(P)) > 0.005)
    rows.push({ c:['OUTRAS RECEITAS', AC(om(P)), AC(om(a)), REC.vr(om(P), om(a))] });
  /* mesmas linhas de total do Resumo (sem a coluna '%', que no Resumo vem em 3 colunas) */
  const sp = { k:'sp', c:Array(4).fill(null) };
  rows.push(sp);
  rows.push({ k:'tl', c:[`Total rec. próprio ${P} × ${a}`,  AC(T.prop(P,true)), AC(T.prop(a,true)), REC.vr(T.prop(P,true), T.prop(a,true))] });
  rows.push({ k:'tl', c:[`Total outras fontes ${P} × ${a}`, AC(T.outr(P,true)), AC(T.outr(a,true)), REC.vr(T.outr(P,true), T.outr(a,true))] });
  rows.push({ k:'tl', c:[`Deduções ${P} × ${a}`,       AC(T.ded(P,true)),  AC(T.ded(a,true)),  REC.vr(T.ded(P,true),  T.ded(a,true))] });
  rows.push({ k:'tl', c:[`Total receitas ${P} × ${a}`,       AC(T.tot(P,true)),  AC(T.tot(a,true)),  REC.vr(T.tot(P,true),  T.tot(a,true))] });
  const tab = RT(['', `ACUMULADO<br>${P}`, `ACUMULADO<br>${a}`, '% VARIAÇÃO'], rows, 't-rec fill');
  PG('', REC.wrap(`RESUMO - % VARIAÇÃO - ATÉ ${mesNome}${REC.suf(v)}`, tab, nomes.length), { cab:false, rows, zfix:true });
};

/* ---------- RECEITAS MENSAIS (2 anos na mesma página) ---------- */
REC.mensal = (v, a, P, M) => {
  const { item } = REC.calc(v), nomes = REC.nomes('mensal');
  const Rf = calcularReceita('ft01','mes'), Ro = calcularReceita('outras','mes'), Rc = calcularReceita('consolidado','mes'), suf = REC.suf(v);
  /* Base da variação: ft01 → própria; outras → outras fontes; consolidado → TOTAL consolidado (própria + outras + deduções). */
  /* No consolidado o total é, literalmente, a linha "TOTAL RECEITA PRÓPRIA" + a linha "TOTAL RECEITA OUTRAS FONTES" (mês a mês). */
  const RCs = { totalBloco: {} };
  for (const y of Object.keys(Rf.totalBloco)) RCs.totalBloco[y] = Rf.totalBloco[y].map((x, i) => (x||0) + ((Ro.totalBloco[y]||[])[i]||0));
  const BV = v === 'outras' ? Ro : v === 'ft01' ? Rf : RCs;
  const tot = (S, ano) => [...S.totalBloco[ano].map(x => F(x)), F(sum(S.totalBloco[ano]))];
  let html = '', todas = [];
  for (const ano of [P, a]) {
    const rows = nomes.map(n => { const s = REC.ser(item,n,a,P)[ano]; return { c:[esc(n), ...s.map(x => F(x)), F(sum(s))] }; });
    if (v !== 'ft01')    rows.push({ k:'b', c:['TOTAL RECEITA OUTRAS FONTES', ...tot(Ro, ano)] });
    if (v !== 'outras')  rows.push({ k:'b', c:['TOTAL RECEITA PRÓPRIA', ...tot(Rf, ano)] });
    if (v === 'consolidado') rows.push({ k:'b', c:['TOTAL RECEITAS', ...tot(RCs, ano)] });
    if (ano === a) {
      rows.push({ k:'sp', c:Array(14).fill(null) });
      rows.push({ k:'vm', c:['Variação mensal', ...ar12(m => m<=M ? PC(BV.totalBloco[P][m-1], BV.totalBloco[a][m-1]) : ''), ''] });
    }
    todas = todas.concat(rows);
    html += `<div class="lt-band">RECEITAS MENSAIS ${ano}${suf}</div>` + RT(['RECEITAS', ...MC, 'Total'], rows, 't-men') + '<div style="height:3mm"></div>';
  }
  const accP = somaAcum(BV.totalBloco, P, M), accA = somaAcum(BV.totalBloco, a, M);
  html += RT([{ t:'Variação do período', cs:2 }], [
    { c:[`Receita de Jan a ${MC[M-1]}/${P}`, F(accP)] },
    { c:[`Receita de Jan a ${MC[M-1]}/${a}`, F(accA)] },
    { c:['Variação proporcional', PC(accP, accA)] }], 't-per');
  PG('', html, { cab:false, rows:todas });
};

/* ---------- COMPARATIVO (2 por página, tabela + gráfico) ---------- */
REC.comparativo = (v, a, P, M) => {
  const { item } = REC.calc(v), { item:ip } = REC.calc(v, 'prevista'), nomes = REC.nomes('mensal');
  const itens = [], add = (nome, sP, sA, cum) => itens.push({ nome, P:sP, A:sA, V:REC.mensalPrev(cum, M) });
  const ft = calcularReceita('ft01','mes'), ftp = calcularReceita('ft01','prevista'), ou = calcularReceita('outras','mes'), oup = calcularReceita('outras','prevista');
  
  if (v !== 'outras') add('TOTAL RECEITA PRÓPRIA', ft.totalBloco[P], ft.totalBloco[a], ftp.totalBloco[a]);
  for (const n of nomes) { const s = REC.ser(item,n,a,P), c = ip[n] ? ip[n].series[a] : _z(); add(n, s[P], s[a], c); }
  if (v !== 'ft01') add('TOTAL RECEITA OUTRAS FONTES', ou.totalBloco[P], ou.totalBloco[a], oup.totalBloco[a]);

  const bloco = it => {
    const rows = []; let sP = 0, sA = 0, sV = 0, tP = 0;
    for (let m = 1; m <= 12; m++) {
      const p = it.P[m-1]||0, x = it.A[m-1]||0, pv = it.V[m-1], ate = m <= M;
      tP += p; if (ate) { sP += p; sA += x; sV += pv||0; }
      
      rows.push({ c:[
        MC[m-1].toLowerCase(), 
        F(p), 
        F(x), 
        PC(p, x),
        null, 
        ate ? F(pv) : '-', 
        ate ? F(x) : '-', 
        ate ? PC(pv, x) : ''
      ] });
    }
    
    rows.push({ k:'s', c:[
      'Subtotal (variação do período)', 
      F(sP), 
      F(sA), 
      PC(sP, sA),
      null, 
      F(sV), 
      F(sA), 
      PC(sV, sA)
    ] });
    
    rows.push({ k:'b', c:[
      'Total', 
      F(tP), 
      F(sA), 
      PC(tP, sA),
      null, 
      '', 
      '', 
      RA(tP, sA)
    ] });

    const bl = { t:'', cls:'blank' };
    
    const tab = RT([
      [bl, { t:esc(it.nome), cs:7, cls:'cap' }, bl],
      [bl, { t:'REALIZADO', cs:3 }, null, { t:String(a), cs:3 }, bl],
      [bl, String(P), String(a), 'Variação %', null, 'Previsto', 'Realizado', 'Variação % (prev/real)']
    ], rows, 't-cmp');

    const ch = chartXL(MC, [
      { n:String(P), c:'#4472c4', v:it.P }, 
      { n:String(a), c:'#ed7d31', v:it.A.map((x,i) => i<M ? x : 0) }
    ], it.nome);
    
    return tab ? `<div class="blk"><div>${tab}</div><div>${ch}</div></div>` : '';
  };
  
  for (let i = 0; i < itens.length; i += 2)
    PG('', `<div class="lt-h">COMPARATIVO DE RECEITAS${REC.suf(v)}</div>` + itens.slice(i, i+2).map(bloco).join(''), { cab:false });
};

/* ---------- RECEITAS TOTAIS (rosca) ---------- */
REC.rosca = (v, a, P, M, anos) => {
  const { R, item } = REC.calc(v), L = (CTX.cfg.receita.relatorios_layout||{}).donut || {}, nomes = L.fatias_ano_anterior || REC.nomes('mensal');
  for (const ano of anos) {
    const lista = (ano === P ? nomes : (L.fatias_ano_vigente || nomes));
    const itens = [];
    for (const n of lista) { const val = item[n] ? somaAcum(item[n].series, ano, 12) : 0; if (Math.abs(val) > 0.004) itens.push({ nome:n, v:val }); }
    const out = somaAcum(REC.resto(R, lista.filter(n => !/^OUTRAS RECEITAS$/i.test(n))), ano, 12);
    if (Math.abs(out) > 0.004 && !lista.some(n => /^OUTRAS RECEITAS$/i.test(n))) itens.push({ nome:'OUTRAS RECEITAS', v:out });
    PG('', `<div class="lt-big">RECEITAS TOTAIS${REC.suf(v)}</div><div class="lt-sub">${ano}</div>${donutXL(itens)}`, { cab:false });
  }
};
