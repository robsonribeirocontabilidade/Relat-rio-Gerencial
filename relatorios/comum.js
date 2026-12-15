/* =============================================================================
   comum.js — base compartilhada dos relatórios (v11)
   Regra de ouro: tabelas e gráficos vazios se autodestroem.
   v11: corrige tamanho das tabelas de receitas (Resumo × Variação) e o auto-zoom.
   ============================================================================= */
const $ = id => document.getElementById(id);
const esc = s => String(s==null?'':s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ea = s => esc(s);
const pm = n => String(n).padStart(2,'0');
const norm = s => String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase();
const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
const MC = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
const sum = (a,f) => a.reduce((s,x)=>s+(f?f(x):x),0);
const ar12 = f => Array.from({length:12},(_,i)=>f(i+1));

const LS = { cfg:'sist_orc_cfg', dic:'sist_orc_dic', base:'sist_orc_base', anos:'sist_orc_anos', ent:'sist_orc_entidade', ordem:'sist_orc_ordem_rel' };
const lsGet = k => { try { return JSON.parse(localStorage.getItem(k)||'null'); } catch(e){ return null; } };
const lsSet = (k,v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} };
const CTX = { cfg:null, dic:null, base:null, a:0, P:0, M:0 };

/* ---------- IndexedDB ---------- */
const DB_NAME = 'sist_orc_db';
const DB_STORE = 'dados';
async function idbGet(key) {
  return new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = e => e.target.result.createObjectStore(DB_STORE);
    req.onsuccess = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(DB_STORE)) return resolve(null);
      const tx = db.transaction(DB_STORE, 'readonly');
      const g = tx.objectStore(DB_STORE).get(key);
      g.onsuccess = () => resolve(g.result);
      g.onerror = () => resolve(null);
    };
    req.onerror = () => resolve(null);
  });
}

async function carregarDados() {
  CTX.cfg  = await idbGet(LS.cfg)  || lsGet(LS.cfg);
  CTX.dic  = await idbGet(LS.dic)  || lsGet(LS.dic);
  CTX.base = await idbGet(LS.base) || lsGet(LS.base);
  const j = async n => { try { const r = await fetch('../dados/'+n); if (r.ok) return await r.json(); } catch(e){} return null; };
  if (!CTX.cfg)  CTX.cfg  = await j('configuracao.json');
  if (!CTX.base) CTX.base = await j('base.json');
  if (!CTX.dic)  CTX.dic  = await j('dicionarios.json') || {};
  return !!(CTX.cfg && CTX.base && CTX.base.per);
}
function anosPadrao() {
  const an = lsGet(LS.anos), g = CTX.cfg && CTX.cfg.geral && CTX.cfg.geral.anos;
  const v = (an && an.vigente) || (g && g.ano_vigente) || new Date().getFullYear();
  return { vigente:+v, anterior:+((an && an.anterior) || (g && g.ano_anterior) || v-1) };
}
const periodosTodos = tipo => Object.values(CTX.base.per).filter(p => p.tipo===tipo);
/* Corte temporal: ao gerar um relatório de (ano a, mês M), só enxergamos a base "como se
   estivéssemos naquela data": anos anteriores completos; ano vigente só até o mês M; nada depois. */
const dentroDoCorte = p => !(CTX.a > 0 && CTX.M > 0) || p.ano < CTX.a || (p.ano === CTX.a && p.mes <= CTX.M);
const periodos = tipo => periodosTodos(tipo).filter(dentroDoCorte);
const regsDe = (tipo, ano, mes) => { const p = CTX.base.per[`${tipo}|${ano}|${mes}`]; return (p && dentroDoCorte(p)) ? p.dados : null; };
function ultimoMes(tipo, ano) { const m = periodosTodos(tipo).filter(p=>p.ano===ano).map(p=>p.mes); return m.length ? Math.max(...m) : 0; }
function mesesAusentes(tipo, ano, M) { return ar12(m=>m).filter(m=>m<=M && !regsDe(tipo,ano,m)).map(pm); }

/* ---------- filtros ---------- */
/* categoria econômica (3=corrente, 4=capital), grupo e modalidade de aplicação (ex.: 50, 90) vêm da natureza "C.G.MM.EE"; usa o campo gravado ou deriva da natureza (bases antigas não precisam reimportar) */
const campoReg = (reg, campo) => {
  const v = reg[campo];
  if (v != null && v !== '') return v;
  const n = String(reg.natureza || '');
  if (campo === 'categoria') return n[0] || '';
  if (campo === 'grupo') return n[2] || '';
  if (campo === 'modalidade') return n.slice(4, 6);
  return v;
};
function okCond(reg, cond) {
  const v = campoReg(reg, cond.campo);
  const N = ['categoria','grupo','modalidade','elemento','subelemento','fonte','atividade','programa','funcao','subfuncao'].includes(cond.campo);
  const val = N ? parseInt(cond.valor,10) : String(cond.valor||'').trim();
  switch (cond.op) {
    case '=':  return N ? parseInt(v,10)===val : norm(v)===norm(cond.valor);
    case '<>': return N ? parseInt(v,10)!==val : norm(v)!==norm(cond.valor);
    case 'em': return (cond.valor||[]).map(x=>N?parseInt(x,10):norm(x)).includes(N?parseInt(v,10):norm(v));
    case 'começa com': return String(v||'').startsWith(String(cond.valor||''));
    case '>': return Number(v)>Number(cond.valor);
    case '<': return Number(v)<Number(cond.valor);
    default: return false;
  }
}
const aplicaFiltro = (reg, filtro) => !filtro || !filtro.length || filtro.every(c=>okCond(reg,c));

/* ---------- Temas de despesa: cada registro pertence a UM ÚNICO tema ----------
   UM TEMA É UMA LISTA DE REGRAS (t.regras). Cada regra:
     { acao:"incluir"|"excluir", filtro:[cond...], de:"AAAA-MM", ate:"AAAA-MM" }   condições (todas) + período opcional
     { acao:"excluir", tema:"NOME DE OUTRO TEMA" }                                  tira o que pertence a outro tema
   O registro entra no tema se alguma regra INCLUIR vigente casar e nenhuma regra EXCETO vigente casar.
   "de"/"ate" são inclusivos e em meses ("2026" = jan a dez); sem datas a regra vale sempre.
   Grupo por fonte = condição "fonte"; por ano/mês = período da regra.
   "EXCETO tema X" usa a definição completa de X (inclusive os períodos dele), então o código fica escrito
   num só lugar. Formato antigo (filtro / regras sem acao / exclusoes / excluir) continua lido normalmente.

   EXCLUSIVIDADE: se mesmo assim dois temas casarem com o mesmo registro, ele fica só com o vencedor e o
   valor nunca é somado duas vezes. Desempate: 1) "prioridade" (menor vence); 2) tema mais específico
   (mais condições numa regra de inclusão); 3) "ordem"; 4) posição na configuração.
   As sobreposições aparecem no relatório "Auditoria de Sobreposições". */
const _kp = (ano, mes) => (ano && mes) ? ano*100 + mes : null;
function _vig(x) { const m = String(x||'').match(/^(\d{4})(?:-(\d{1,2}))?$/); return m ? { a:+m[1], m:m[2] ? +m[2] : null } : null; }
function regraVigente(g, k) {
  if (!g.de && !g.ate) return true;
  if (k == null) return true;                       // registro sem período conhecido: não dá para avaliar
  const de = _vig(g.de), ate = _vig(g.ate);
  if (de  && k < de.a*100  + (de.m  || 1))  return false;
  if (ate && k > ate.a*100 + (ate.m || 12)) return false;
  return true;
}
/* lista normalizada: [{ acao, filtro?, tema?, de?, ate? }] (lê o formato novo e o antigo) */
function regrasDoTema(t) {
  const out = [];
  if (t.filtro && t.filtro.length) out.push({ acao:'incluir', filtro:t.filtro });
  for (const g of (t.regras || [])) out.push(Object.assign({ acao:'incluir' }, g));
  for (const g of (t.exclusoes || [])) out.push(Object.assign({}, g, { acao:'excluir' }));
  for (const n of (t.excluir || [])) out.push({ acao:'excluir', tema:n });
  return out;
}
const _inc = t => regrasDoTema(t).filter(g => g.acao !== 'excluir' && g.filtro && g.filtro.length);
const temIncluir = t => _inc(t).length > 0;
const temaEspecif = t => Math.max(0, ..._inc(t).map(g => g.filtro.length));

let _tvCache = { cfg:null, temas:null, ord:[], mapa:new WeakMap() };
function temasCriterio() {
  const ts = (CTX.cfg.despesa && CTX.cfg.despesa.temas) || [];
  if (_tvCache.cfg !== CTX.cfg || _tvCache.temas !== ts) {
    const ord = ts.map((t, i) => ({ t, i }))
      .filter(({ t }) => !['valor_fixo','residual','total','reservado_zero'].includes(t.tipo) && temIncluir(t))
      .sort((x, y) => (x.t.prioridade ?? 1e6) - (y.t.prioridade ?? 1e6) || temaEspecif(y.t) - temaEspecif(x.t)
                      || (x.t.ordem ?? 9999) - (y.t.ordem ?? 9999) || x.i - y.i)
      .map(o => o.t);
    _tvCache = { cfg:CTX.cfg, temas:ts, ord, mapa:new WeakMap() };
  }
  return _tvCache.ord;
}
/* o tema casa com o registro, antes de resolver sobreposição (k = ano*100+mês do período do registro) */
function temaBruto(r, t, k, visit) {
  visit = visit || new Set();
  if (visit.has(t.nome)) return false;              // proteção contra "EXCETO tema" circular
  visit.add(t.nome);
  const rs = regrasDoTema(t);
  if (!rs.some(g => g.acao !== 'excluir' && g.filtro && g.filtro.length && regraVigente(g, k) && aplicaFiltro(r, g.filtro))) return false;
  for (const g of rs) {
    if (g.acao !== 'excluir' || !regraVigente(g, k)) continue;
    if (g.tema != null) {
      const x = (CTX.cfg.despesa.temas || []).find(y => y.nome === g.tema);
      if (x && temaBruto(r, x, k, new Set(visit))) return false;
    } else if (g.filtro && g.filtro.length && aplicaFiltro(r, g.filtro)) return false;
  }
  return true;
}
/* todos os temas que casam com o registro, em ordem de prioridade (o 1º é o vencedor).
   ano/mes: período do registro (se omitidos, usa r.ano / r.mes). */
function temasDoRegistro(r, ano, mes) {
  const ord = temasCriterio(), k = _kp(ano ?? r.ano, mes ?? r.mes);
  const c = _tvCache.mapa.get(r);
  if (c && c.k === k) return c.h;
  const h = ord.filter(t => temaBruto(r, t, k));
  _tvCache.mapa.set(r, { k, h });
  return h;
}
const casaTema = (r, t, ano, mes) => { const h = temasDoRegistro(r, ano, mes); return h.length > 0 && h[0] === t; };

function fontesDaVisao(visao) {
  const fpv = (CTX.cfg.editavel && CTX.cfg.editavel.fontes_por_visao) || {};
  if (visao === 'todas') return null;
  if (visao === 'ft01')  return fpv.ft01 || [1];
  if (visao === 'outras') return fpv.outras_fontes || [2,3,4,5,6,7,8,9];
  return null;
}

/* ============================================================
   Motor Despesa
   ============================================================ */
function calcularDespesa(visao, metrica='liquidado') {
  const cfg = CTX.cfg;
  const anos = [CTX.P, CTX.a];
  const fontesVisao = fontesDaVisao(visao === 'consolidado' ? 'todas' : visao);
  const regs = [];
  for (const p of periodos('desp')) {
    if (!anos.includes(p.ano)) continue;
    for (const r of p.dados) {
      if (fontesVisao && r.fonte!=null && !fontesVisao.includes(r.fonte)) continue;
      regs.push(Object.assign({}, r, { ano:p.ano, mes:p.mes, _v:r[metrica]||0 }));
    }
  }
  const totalBloco = {}; for (const a of anos) totalBloco[a] = Array(12).fill(0);
  for (const r of regs) totalBloco[r.ano][r.mes-1] += r._v;

  const fontesFt01   = fontesDaVisao('ft01')   || [1];
  const fontesOutras = fontesDaVisao('outras') || [2,3,4,5,6,7,8,9];

  function serieDoTema(tema) {
    const out = {}; for (const a of anos) out[a] = Array(12).fill(0);
    const universos = visao === 'consolidado' ? [fontesFt01, fontesOutras] : [fontesVisao];
    for (const uf of universos) {
      for (const r of regs) {
        if (uf && r.fonte!=null && !uf.includes(r.fonte)) continue;
        if (!casaTema(r, tema, r.ano, r.mes)) continue;
        out[r.ano][r.mes-1] += r._v;
      }
    }
    return out;
  }

  const itens = [];
  for (const t of (cfg.despesa.temas||[])) {
    if (['valor_fixo','residual','total','reservado_zero'].includes(t.tipo)) continue;
    if (t['só_em'] && t['só_em'] !== (visao==='consolidado'?'':visao)) continue;
    itens.push({ nome:t.nome, tipo:t.tipo||'criterio', series: serieDoTema(t) });
  }
  for (const t of (cfg.despesa.temas||[])) {
    if (t.tipo !== 'valor_fixo') continue;
    const s = {}; for (const a of anos) s[a] = Array(12).fill(0);
    const somaTemas = (ano, mes) => sum(itens, it => it.series[ano][mes-1]);
    for (const a of anos) for (let m=1;m<=12;m++) {
      if (somaTemas(a,m) > 0) s[a][m-1] = t.valor_mensal || 0;
    }
    itens.push({ nome:t.nome, tipo:'valor_fixo', series:s });
  }
  const somaItens = {}; for (const a of anos) somaItens[a] = Array(12).fill(0);
  for (const it of itens) for (const a of anos) for (let m=0;m<12;m++) somaItens[a][m] += it.series[a][m];
  const outras = {}; for (const a of anos) outras[a] = Array(12).fill(0);
  for (const a of anos) for (let m=0;m<12;m++) outras[a][m] = totalBloco[a][m] - somaItens[a][m];

  return { itens, outras, totalBloco, totalLiquidado: totalBloco, totais: totalBloco };
}

/* ============================================================
   Motor Receita
   ============================================================ */
/* Rubrica redutora (sinal = -1): o valor entra SEMPRE negativo, qualquer que seja o sinal do balancete
   (deduções já vêm negativas no balancete; multiplicar por -1 as tornaria positivas). */
function valorComSinal(rub, v) { return rub.sinal === -1 ? -Math.abs(v) : v; }

const _avConf = new Set();
function avisarConflitoReceita(visao, r, rubs) {
  const k = rubs.map(x => x.nome).join(' | ') + '#' + r.codigo;
  if (_avConf.has(k)) return; _avConf.add(k);
  console.warn(`[receita ${visao}] o código ${r.codigo} casa com mais de uma rubrica (${rubs.map(x=>x.nome).join(', ')}); ficou só na primeira (pela ordem).`);
}

function calcularReceita(visao, campo='mes') {
  const cfg = CTX.cfg;
  const anos = [CTX.P, CTX.a];
  const fontesVisao = fontesDaVisao(visao === 'consolidado' ? 'todas' : visao);
  const regs = [];
  for (const p of periodos('rec')) {
    if (!anos.includes(p.ano)) continue;
    for (const r of p.dados) {
      if (fontesVisao && r.fonte!=null && !fontesVisao.includes(r.fonte)) continue;
      regs.push({ r, ano:p.ano, m:p.mes, v:r[campo]||0, fonte:r.fonte });
    }
  }
  /* Regra única de casamento (mesma do editor de rubricas):
       - se a rubrica tem `fontes`, a fonte do registro precisa estar na lista;
       - se tem prefixos/códigos exatos, o código precisa bater (interseção com a fonte);
       - rubrica `por_fonte` sem código casa só pela fonte. */
  const casa = (rub, r, ano, mes) => {
    const k = _kp(ano, mes);
    if (!regraVigente(rub, k)) return false;          /* vigência da rubrica (campos de/ate, AAAA-MM) */
    const temFontes = Array.isArray(rub.fontes) && rub.fontes.length > 0;
    if (temFontes) { const f = r.fonte == null ? null : parseInt(r.fonte, 10); if (!rub.fontes.map(Number).includes(f)) return false; }
    else if (rub.tipo === 'por_fonte') return false;
    /* NOVO: rubrica com regras INCLUI/EXCETO (cada uma com condições e período próprio), igual aos temas de despesa */
    if (Array.isArray(rub.regras) && rub.regras.length) {
      const rs = rub.regras.map(g => Object.assign({ acao:'incluir' }, g));
      const vale = g => g.filtro && g.filtro.length && regraVigente(g, k) && aplicaFiltro(r, g.filtro);
      if (!rs.some(g => g.acao !== 'excluir' && vale(g))) return false;
      if (rs.some(g => g.acao === 'excluir' && vale(g))) return false;
      return true;
    }
    const temCodigo = (rub.prefixos && rub.prefixos.length) || (rub.codigos_exatos && rub.codigos_exatos.length);
    if (temCodigo) {
      const c = String(r.codigo || '');
      return !!((rub.codigos_exatos||[]).includes(c) || (rub.prefixos||[]).some(p => c.startsWith(p)));
    }
    return temFontes;
  };

  const rubs = (cfg.receita.rubricas||[]).filter(r => r.tipo !== 'residual_receita');
  const itens = [], itemDe = new Map();
  for (const rub of rubs) if (rub.tipo !== 'por_fonte') { const it = { nome:rub.nome, tipo:'criterio', sinal: rub.sinal===-1 ? -1 : 1, series:{} }; for (const a of anos) it.series[a] = Array(12).fill(0); itens.push(it); itemDe.set(rub, it); }
  for (const rub of rubs) if (rub.tipo === 'por_fonte')  { const it = { nome:rub.nome, tipo:'por_fonte', sinal: rub.sinal===-1 ? -1 : 1, series:{} }; for (const a of anos) it.series[a] = Array(12).fill(0); itens.push(it); itemDe.set(rub, it); }

  /* Cada registro vai para UMA rubrica (a primeira, pela "ordem"); o que não casar com nenhuma é o RESIDUAL
     do próprio grupo (ft01, outras ou consolidado). O residual é somado direto, não por subtração. */
  const prioridade = rubs.map((r,k) => ({ r, k })).sort((p,q) => ((p.r.ordem||9999) - (q.r.ordem||9999)) || (p.k - q.k)).map(p => p.r);
  const totalBloco = {}, outras = {};
  for (const a of anos) { totalBloco[a] = Array(12).fill(0); outras[a] = Array(12).fill(0); }
  for (const x of regs) {
    const alvo = prioridade.filter(rub => (!rub.a_partir_de || x.ano >= rub.a_partir_de) && casa(rub, x.r, x.ano, x.m));
    if (alvo.length) {
      const v = valorComSinal(alvo[0], x.v);
      itemDe.get(alvo[0]).series[x.ano][x.m-1] += v;
      totalBloco[x.ano][x.m-1] += v;
      if (alvo.length > 1) avisarConflitoReceita(visao, x.r, alvo);
    } else {
      outras[x.ano][x.m-1] += x.v;
      totalBloco[x.ano][x.m-1] += x.v;
    }
  }
  if (visao === 'consolidado') {
    const fe = [...fontesDaVisao('ft01')||[], ...fontesDaVisao('outras')||[]];
    const fora = regs.filter(x => x.fonte == null || !fe.includes(x.fonte));
    if (fora.length && !calcularReceita._avFora) { calcularReceita._avFora = true;
      console.warn(`[receita] ${fora.length} registro(s) com fonte vazia ou fora das listas de Recurso Próprio/Outras Fontes: entram no Consolidado, mas não somam em nenhum dos dois grupos.`, fora.slice(0,5).map(x => x.r.codigo + ' (fonte ' + x.fonte + ')')); }
  }

  const totais = {}; for (const a of anos) totais[a] = Array(12).fill(0);
  const itensPorNome = {}; for (const it of itens) itensPorNome[it.nome] = it;
  for (const tot of (cfg.receita.totais||[])) {
    for (const a of anos) for (let m=1;m<=12;m++) {
      let s = 0;
      for (const n of (tot.soma||[])) {
        if (itensPorNome[n]) s += itensPorNome[n].series[a][m-1];
        else if (n === 'OUTRAS RECEITAS') s += outras[a][m-1];
      }
      totais[a][m-1] = s;
    }
  }
  return { itens, outras, totalBloco, totalLiquidado: totalBloco, totais };
}

/* ---------- Helpers de Soma ---------- */
function somaMes(series, ano, mes) { return (series[ano] && series[ano][mes-1]) || 0; }
function somaAcum(series, ano, mes) { let s=0; for (let m=1;m<=mes;m++) s += somaMes(series,ano,m); return s; }
function somaTotal(series, ano) {
  if (Array.isArray(series)) return series.reduce((s,x)=>s+(x||0),0);
  if (series && ano != null && Array.isArray(series[ano])) return series[ano].reduce((s,x)=>s+(x||0),0);
  return 0;
}
function totalSerie(series, ano) { return somaTotal(series, ano); }

function totalBlocoAcum(visao, ano, M) {
  const fontes = visao==='consolidado' ? null : fontesDaVisao(visao);
  let s = 0;
  for (const p of periodos('desp')) {
    if (p.ano !== ano || p.mes > M) continue;
    for (const r of p.dados) {
      if (fontes && r.fonte!=null && !fontes.includes(r.fonte)) continue;
      s += (r.liquidado||0);
    }
  }
  return s;
}
function totalBlocoMes(visao, ano, mes) {
  const fontes = visao==='consolidado' ? null : fontesDaVisao(visao);
  let s = 0;
  for (const p of periodos('desp')) {
    if (p.ano !== ano || p.mes !== mes) continue;
    for (const r of p.dados) {
      if (fontes && r.fonte!=null && !fontes.includes(r.fonte)) continue;
      s += (r.liquidado||0);
    }
  }
  return s;
}
function totaisSecretaria(visao, ano, M) {
  const fontes = visao==='consolidado' ? null : fontesDaVisao(visao);
  const mapa = new Map();
  for (const u of (CTX.cfg.despesa.unidades||[])) mapa.set(u.apelido, { mes:0, acum:0 });
  for (const p of periodos('desp')) {
    if (p.ano !== ano) continue;
    for (const r of p.dados) {
      if (fontes && r.fonte!=null && !fontes.includes(r.fonte)) continue;
      const u = (CTX.cfg.despesa.unidades||[]).find(x=>x.nomes_no_sistema.some(n=>norm(typeof n==='string'?n:n.nome)===norm(r.unidade)));
      const ap = u ? u.apelido : '(sem de/para)';
      if (!mapa.has(ap)) mapa.set(ap, { mes:0, acum:0 });
      const o = mapa.get(ap);
      if (p.mes === M) o.mes += (r.liquidado||0);
      if (p.mes <= M) o.acum += (r.liquidado||0);
    }
  }
  return mapa;
}
function totaisTema(visao, tema, ano, M) {
  const fontes = visao==='consolidado' ? null : fontesDaVisao(visao);
  let mes=0, acum=0;
  for (const p of periodos('desp')) {
    if (p.ano !== ano) continue;
    for (const r of p.dados) {
      if (fontes && r.fonte!=null && !fontes.includes(r.fonte)) continue;
      if (!casaTema(r, tema, p.ano, p.mes)) continue;
      if (p.mes === M) mes += (r.liquidado||0);
      if (p.mes <= M) acum += (r.liquidado||0);
    }
  }
  return { mes, acum };
}

/* ---------- Formatação ---------- */
const ST = { ent:'', sub:'', arr:false, pgs:[], avisos:[], tema:'' };
const aviso = t => ST.avisos.push(t);
const nf = (v,d) => (v==null||isNaN(v)) ? '–' : Number(v).toLocaleString('pt-BR',{minimumFractionDigits:d,maximumFractionDigits:d});
const F  = v => v==null||Math.abs(v)<0.005 ? '–' : nf(ST.arr?Math.round(v):v, ST.arr?0:2);
const FR = v => v==null||Math.abs(v)<0.005 ? '–' : 'R$ '+nf(ST.arr?Math.round(v):v, ST.arr?0:2);
const FP = v => v==null||isNaN(v) ? '–' : nf(v*100,2)+'%';
const PC = (x,y) => (x==null||y==null||!x) ? '–' : nf((y-x)/Math.abs(x)*100,2)+'%';
const SH = (v,t) => (v==null||!t) ? '–' : nf(v/t*100,2)+'%';
const RA = (x,y) => (!x||y==null) ? '–' : nf(y/x*100,2)+'%';

/* ---------- Layout e Gráficos ---------- */

const LAY_CSS = `
/* ===== IDENTIDADE VISUAL (v11) ===== */
.pg.th-rec{--c1:#05536f}.pg.th-desp{--c1:#3f8f6b}
.pg.th-rec h2,.pg.th-desp h2{background:var(--c1);color:#fff;border:0;font:bold 17pt Arial,sans-serif;text-align:center;padding:2mm 0;margin:0 0 4mm}
.pg.th-rec .in.cv,.pg.th-desp .in.cv{border-left-color:var(--c1)}
.wrap-fit{display:inline-block;max-width:100%}
.lt-bar{display:block;background:#05536f;color:#fff;font:bold 17pt Arial,sans-serif;text-align:center;padding:2mm 0;margin:0 0 4mm}
.lt-h{font:16pt Arial,sans-serif;color:#000;margin:0 0 3mm}
.lt-big{font:30pt Arial,sans-serif;color:#000;margin:0 0 1mm}
.lt-sub{font:26pt Arial,sans-serif;color:#7f7f7f;text-align:center;margin:0}
.lt-band{background:#eef0f7;color:#222;font:300 15pt 'Segoe UI Light','Gill Sans','Trebuchet MS',Arial,sans-serif;text-align:center;padding:1mm 0;margin:0 0 1mm;letter-spacing:.4px}
.lt-cap{font-size:7pt;color:#444;margin:1mm 0 0}
.ac{display:inline-flex;justify-content:space-between;gap:6px;width:100%;}.ac i{font-style:normal}.ac b{font-weight:inherit}
.rt .gap{background:none!important;border:0!important;padding:0!important;width:3mm}
.rt th.blank{background:none!important;border:0!important}

/* ===== [CORRIGIDO] receitas: resumo / variação =====
   table-layout:auto + min-width nas colunas numéricas:
   - deixa a tabela dimensionar pelo conteúdo (não corta)
   - dá a MESMA régua de coluna ao Resumo (9 col) e ao Variação (4 col)
   - sem overflow:hidden (que estava escondendo o vazamento e mascarando o corte) */
.rt.t-rec{
  border-collapse:collapse;
  width:auto;
  font:10pt Arial,sans-serif;
}
.rt.t-rec th,.rt.t-rec td{
  padding:2px 7px;
  white-space:nowrap;
  vertical-align:middle;
}
.rt.t-rec th:first-child,.rt.t-rec td:first-child{
  width:auto;
  min-width:42mm;
}
.rt.t-rec th:not(:first-child),.rt.t-rec td:not(:first-child){
  min-width:22mm;
  text-align:right;
}
.rt.t-rec th{background:#05536f;color:#fff;border:1px solid #000;font-weight:bold}
.rt.t-rec td{background:#ffc596;border:1px solid #000;color:#000}
.rt.t-rec td:first-child{background:#ff9b94;font-weight:bold;text-align:right}
.rt.t-rec tr.tl td{background:#fde4d6;font-size:8.5pt}.rt.t-rec tr.tl td:first-child{background:#ff9b94}
.rt.t-rec tr.hi td{background:#fff;font-style:italic;font-weight:normal;text-align:center;font-size:8.5pt}.rt.t-rec tr.hi td:first-child{background:none;border:0}
.rt.t-rec tr.sp td{border:0!important;background:none!important;height:4mm;padding:0}
.rt.t-rec td.gap{border:0}
/* v12: Resumo e % Variação ocupam a MESMA largura da página (fixed layout):
   1ª coluna 34%, colunas-espaço 3mm, demais colunas dividem o resto por igual. */
.wrap-fit.fill{display:block;width:100%}
.rt.t-rec.fill{width:100%;table-layout:fixed}
.rt.t-rec.fill th:first-child,.rt.t-rec.fill td:first-child{width:34%;min-width:0}
.rt.t-rec.fill th:not(:first-child),.rt.t-rec.fill td:not(:first-child){min-width:0}
.rt.t-rec.fill th.gap,.rt.t-rec.fill td.gap{width:3mm;padding:0}
/* v13: títulos das colunas quebram em 2 linhas (antes: nowrap + colunas fixas = texto invadia a coluna vizinha) */
.rt.t-rec.fill th{white-space:normal!important;word-break:normal;overflow:hidden;text-align:center;line-height:1.15;font-size:8.5pt;padding:2px 3px}
.rt.t-rec.fill td{overflow:hidden;padding:2px 4px}
.rt.t-rec.big{font-size:12pt}
.rt.t-rec.big td,.rt.t-rec.big th{padding:3px 8px}
.rt.t-rec.big th:not(:first-child),.rt.t-rec.big td:not(:first-child){min-width:26mm}
.rt.t-rec.big td:first-child,.rt.t-rec.big th:first-child{min-width:50mm}

/* receitas: mensal */
.rt.t-men{border-collapse:collapse;width:100%;font:6.4pt Arial,sans-serif}
.rt.t-men th{background:#5e6b8d;color:#e8ecf5;font-weight:300;border:1px solid #fff;padding:1px 3px;text-align:center}
.rt.t-men td{background:#fff;border:1px solid #c9ccd6;padding:1px 4px;text-align:right;white-space:nowrap}
.rt.t-men td:first-child{background:#a9b4cd;text-align:right;color:#1c2540;font-weight:500}
.rt.t-men tr.b td{background:#c8d0e8;font-weight:600}.rt.t-men tr.b td:first-child{background:#b9c3df}
.rt.t-men tr.vm td{background:#fff;text-align:center}.rt.t-men tr.vm td:first-child{background:#c6e0b4;font-weight:bold;font-size:8pt;text-align:center}
.rt.t-men tr.sp td{border:0!important;background:none!important;height:3mm;padding:0}
.rt.t-per{border-collapse:collapse;width:auto;font:7pt Arial,sans-serif}
.rt.t-per th{background:#c6e0b4;color:#000;border:1px solid #000;padding:2px 10px;font-size:9pt}
.rt.t-per td{background:#fff;border:1px solid #000;padding:1px 6px;text-align:right}.rt.t-per td:first-child{font-weight:bold;text-align:right}
/* receitas: comparativo */
.rt.t-cmp{border-collapse:collapse;width:auto;font:8pt Arial,sans-serif}
.rt.t-cmp th{background:#8e9ab6;color:#000;border:1px solid #000;font-weight:bold;padding:2px 6px}
.rt.t-cmp th.cap{background:#d6dce5;border:0;font-weight:normal;font-size:8.5pt}
.rt.t-cmp td{background:#fff;border:1px solid #000;padding:1px 6px;text-align:right;white-space:nowrap}
.rt.t-cmp td:first-child{text-align:center;white-space:normal}
.rt.t-cmp tr.s td{height:9mm;font-size:7.5pt;background:#fff;font-weight:normal}.rt.t-cmp td:first-child{min-width:24mm}.rt.t-cmp tr.s td:first-child{text-align:center;line-height:1.1}
.rt.t-cmp tr.b td{font-weight:bold}
/* despesas */
.rt.t-dsp{border-collapse:collapse;width:100%;font:8pt Arial,sans-serif}
.rt.t-dsp th{background:#4e9a79;color:#fff;border:1px solid #222;padding:2px 5px;font-weight:bold}
.rt.t-dsp td{background:#fff;border:1px solid #222;padding:1px 5px;text-align:right;white-space:nowrap}
.rt.t-dsp td:first-child{background:#7dbb9c;color:#fff;font-weight:bold;text-align:left}
.rt.t-dsp.ctr td:first-child{text-align:center}
.rt.t-dsp tr.b td{background:#e8f3ee;font-weight:bold}.rt.t-dsp tr.b td:first-child{background:#e8636d;color:#fff}
.rt.t-dsp tr.s td{background:#fff;font-style:italic}.rt.t-dsp tr.s td:first-child{background:#e8636d;color:#fff;font-style:normal;white-space:normal;text-align:center;line-height:1.1}
.xlc{width:100%}
.dlg{display:grid;grid-template-columns:repeat(3,1fr);gap:1mm 6mm;font-size:8pt;color:#595959;margin-top:2mm}
.dlg span.q{display:inline-block;width:8px;height:8px;margin-right:4px;border:1px solid rgba(0,0,0,.35)}
/* despesas: identidade verde */
.pg.th-desp .lt-bar{background:var(--c1)}
.rt.t-dsp{width:auto;min-width:50%}
.rt.t-dsp.full{width:100%}
.rt.t-dsp th.cap{background:#3f8f6b;font-size:9pt;letter-spacing:.3px}
.rt.t-dsp.mx{width:100%;font-size:6.8pt}.rt.t-dsp.mx td,.rt.t-dsp.mx th{padding:1px 3px}
.rt.t-dsp td{text-align:right}
.rt.t-dsp td:first-child{white-space:nowrap}
.rt.t-dsp tr.b td{background:#e8f3ee;font-weight:bold}
.rt.t-dsp tr.b td:first-child{background:#e8636d;color:#fff}
.rt.t-dsp tr.o td{font-style:italic;color:#444}
.rt.t-dsp td.gap,.rt.t-dsp th.gap{width:3mm}
.blk.wide>div:first-child{flex:0 0 54%}
.rt.t-dsp.sec{width:100%;min-width:0;font-size:7pt}
.rt.t-dsp.sec td:first-child{white-space:normal;line-height:1.1}
.rt.t-dsp.sec td,.rt.t-dsp.sec th{padding:1px 3px}
.rt.t-dsp.sec .ac{min-width:0;gap:2px}
.rt.t-dsp .ac{min-width:14mm}
.lt-h{font-weight:bold;letter-spacing:.3px}
`;
const OVL_CSS = `
.ovl{position:fixed;inset:0;background:rgba(20,30,45,.45);z-index:9999;display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif}
.ovl .bx{background:#fff;border-radius:10px;padding:20px 24px;min-width:340px;max-width:92vw;box-shadow:0 10px 30px rgba(0,0,0,.3);color:#222}
.ovl .tt{font-weight:600;margin-bottom:10px}
.ovl .trk{height:10px;background:#e3e7ee;border-radius:6px;overflow:hidden}
.ovl .fil{height:100%;width:0;background:#1b5e9e;transition:width .15s}
.ovl .fil.ind{width:35%;animation:ovli 1s infinite ease-in-out}
@keyframes ovli{0%{margin-left:-35%}100%{margin-left:100%}}
.ovl .pc{font-size:12px;color:#666;margin-top:6px;text-align:right;min-height:14px}
.ovl .cm{width:540px}.ovl .sm{color:#666;font-size:12px;margin:0 0 8px}
.ovl .lst{max-height:50vh;overflow:auto;border:1px solid #ddd;border-radius:6px}
.ovl .it{display:flex;justify-content:space-between;align-items:center;padding:6px 10px;border-bottom:1px solid #eee}
.ovl .md{margin:10px 0;font-size:12px;line-height:1.7}
.ovl .ac2{display:flex;gap:8px;margin-top:10px}
.ovl button{font:inherit;padding:4px 10px;border:1px solid #bbb;border-radius:6px;background:#fff;cursor:pointer}
.ovl button.p{background:#1b5e9e;color:#fff;border-color:#1b5e9e}.ovl button:disabled{opacity:.35;cursor:default}
`;

const REL_CSS = `
@page{size:A4 landscape;margin:8mm}
.pg{width:281mm;height:194mm;box-sizing:border-box;overflow:hidden;position:relative;background:#fff;color:#111;font:9pt Arial,sans-serif;page-break-after:always;break-after:page;margin:0 0 12px;border:1px solid #bbb}
.pg .in{padding:5mm 6mm 9mm}
.pg .in.cv{height:100%;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;border-left:14mm solid #1b5e9e}
.pg h2{font-size:12pt;margin:0 0 3mm;padding-bottom:1mm;border-bottom:2px solid #1b5e9e;color:#1b5e9e}
.pg h3{font-size:9pt;margin:1mm 0;color:#333}
.pf{position:absolute;left:6mm;right:6mm;bottom:3mm;font-size:7pt;color:#666;display:flex;justify-content:space-between}
.rt{border-collapse:collapse;width:100%;font-size:7.5pt}
.rt th{background:#1b5e9e;color:#fff;padding:1px 3px;text-align:center;border:1px solid #fff;font-weight:600}
.rt td{padding:1px 3px;border-bottom:1px solid #ddd;text-align:right;white-space:nowrap}
.rt td:first-child{text-align:left;white-space:normal}
.rt tr.b td{font-weight:bold;background:#e8eef5}
.rt tr.s td{font-weight:bold;background:#fde9e7}
.blk{display:flex;gap:4mm;align-items:flex-start;margin-bottom:3mm}
.blk>div:first-child{flex:0 0 50%}.blk>div:last-child{flex:1}
#rp{overflow-x:auto}
.bar{font:14px system-ui,sans-serif;display:flex;gap:10px;flex-wrap:wrap;align-items:center;padding:10px;background:#f2f4f7;border-bottom:1px solid #ccc;margin-bottom:12px}
.bar input,.bar select,.bar button{font:inherit;padding:5px 8px;border:1px solid #bbb;border-radius:6px;background:#fff}
.bar button.p{background:#1b5e9e;color:#fff;border-color:#1b5e9e}
.bar input[type=number]{width:80px}.bar .msg{color:#b3261e}

${LAY_CSS}
${OVL_CSS}
/* ===== MODO COMPACTO ===== */
body.compacto .pg { width:281mm; height:auto; min-height:80mm; page-break-after:auto; break-after:auto; margin:0 0 4px; }
body.compacto .pg .in { padding:3mm 4mm; }
body.compacto .pg h2 { font-size:10pt; margin:0 0 1.5mm; }
body.compacto .rt { font-size:6.5pt; }
body.compacto .rt th { padding:0 2px; }
body.compacto .rt td { padding:0 2px; }
body.compacto .pf { position:static; font-size:6pt; margin-top:1mm; }
body.compacto #rp { column-count:1; }

@media print{
  body{padding:0!important;margin:0!important}
  body>*:not(#rp){display:none!important}
  #rp{overflow:visible}
  .pg{margin:0;border:0}
  .pg:last-child{page-break-after:auto;break-after:auto}
  .np{display:none!important}
  body.compacto .pg { page-break-after:auto; break-after:auto; height:auto; min-height:0; }
}
`;

/* ============================================================
   RT — Tabela com Autodestruição se Vazia
   ============================================================ */
const RT = (h, rows, preset) => {
  rows = rows || [];
  const txt = c => (c && typeof c === 'object') ? String(c.t==null?'':c.t) : String(c==null?'':c);
  const temDados = rows.some(r => r && r.c && r.c.slice(1).some(cel => {
    const s = txt(cel).replace(/<[^>]+>/g,'').replace(/R\$|%|\s/g,'').trim();
    if (!s || s === '–' || s === '-') return false;
    const n = parseFloat(s.replace(/\./g,'').replace(',','.'));
    return !isNaN(n) && Math.abs(n) > 0.004;
  }));
  if (!temDados) return '';
  const cls = preset || (ST.tema==='desp' ? 't-dsp' : ST.tema==='rec' ? 't-rec' : '');
  /* célula: string | null (coluna-espaço) | {t, cs, rs, cls} */
  const cel = (c, tag) => {
    if (c === null) return `<${tag} class="gap"></${tag}>`;
    if (typeof c === 'object') return `<${tag}${c.cs?` colspan="${c.cs}"`:''}${c.rs?` rowspan="${c.rs}"`:''}${c.cls?` class="${c.cls}"`:''}>${c.t==null?'':c.t}</${tag}>`;
    return `<${tag}>${c}</${tag}>`;
  };
  const hh = Array.isArray(h[0]) ? h : [h];            // uma ou várias linhas de cabeçalho
  return `<table class="rt ${cls}">` + hh.map(l => '<tr>' + l.map(c => cel(c,'th')).join('') + '</tr>').join('') +
    rows.map(r => `<tr class="${r.k||''}">` + r.c.map(x => cel(x,'td')).join('') + '</tr>').join('') + '</table>';
};

/* ============================================================
   PG — Injeção de Página com validação
   ============================================================ */
const PG = (titulo, html, opts = {}) => {
  if (!opts.sempre) {
    let temDado;
    if (Array.isArray(opts.rows)) {
      temDado = temValorLinhas(opts.rows);
    } else {
      temDado = htmlTemValor(html);
    }
    if (!temDado) return;
  }
  const th = ST.tema ? ' th-'+ST.tema : '';
  const cab = opts.cab === false ? '' : `<h2>${titulo}</h2>`;
  ST.pgs.push(`<section class="pg${th}${opts.zfix?' zfix':''}"><div class="in">${cab}${html}</div><div class="pf"><span>${esc(ST.ent)}</span><span>${ST.sub}</span><span>pág. @@</span></div></section>`);
};

/** Alias retrocompatível */
const PG_IF = (titulo, html, rows) => {
  if (rows !== undefined) PG(titulo, html, { rows });
  else PG(titulo, html);
};

const capa = (tit, sub, av) => ST.pgs.push(`<section class="pg${ST.tema?' th-'+ST.tema:''}"><div class="in cv"><div style="font-size:12pt;color:#555;letter-spacing:2px">${esc(ST.ent)||'&nbsp;'}</div><div style="font-size:34pt;font-weight:bold;color:var(--c1,#1b5e9e);margin:8mm 0 3mm">${tit}</div><div style="font-size:14pt;color:#333">${sub}</div><div style="margin-top:16mm;font-size:9pt;color:#777">Gerado em ${new Date().toLocaleDateString('pt-BR')}</div>${av?`<div style="margin-top:8mm;font-size:9pt;color:#b3261e;max-width:200mm">${av}</div>`:''}</div></section>`);

/* ============================================================
   Gráficos — com Autodestruição se Vazios
   ============================================================ */
function chartVertical(lab, ser) {
  const temDados = ser.some(s => s.v && s.v.some(v => Math.abs(v || 0) > 0.004));
  if (!temDados) return ''; 

  const w=520,h=210,pl=48,pb=18,pt=16,W=w-pl-6,H=h-pt-pb,mx=Math.max(1,...ser.flatMap(s=>s.v.map(x=>x||0))),g=W/lab.length,bw=g*.8/ser.length,
    fs=v=>v>=1e6?nf(v/1e6,1)+' mi':v>=1e3?Math.round(v/1e3)+' mil':Math.round(v);
  let o=`<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto" font-family="Arial" font-size="9">`;
  for(let i=0;i<=4;i++){const y=pt+H-H*i/4;o+=`<line x1="${pl}" x2="${w-6}" y1="${y}" y2="${y}" stroke="#ddd"/><text x="${pl-3}" y="${y+3}" text-anchor="end" fill="#555">${fs(mx*i/4)}</text>`;}
  lab.forEach((l,i)=>{ser.forEach((s,j)=>{const v=Math.max(0,s.v[i]||0),bh=H*v/mx;o+=`<rect x="${(pl+i*g+g*.1+j*bw).toFixed(1)}" y="${(pt+H-bh).toFixed(1)}" width="${(bw*.92).toFixed(1)}" height="${bh.toFixed(1)}" fill="${s.c}"/>`;});o+=`<text x="${(pl+i*g+g/2).toFixed(1)}" y="${h-5}" text-anchor="middle" fill="#555">${l}</text>`;});
  ser.forEach((s,j)=>{o+=`<rect x="${pl+j*70}" y="2" width="8" height="8" fill="${s.c}"/><text x="${pl+j*70+11}" y="10" fill="#333">${s.n}</text>`;});
  return o+'</svg>';
}

function chartHorizontal(lab, ser) {
  const temDados = ser.some(s => s.v && s.v.some(v => Math.abs(v || 0) > 0.004));
  if (!temDados) return ''; 

  /* proporção ajustada: barras e rótulos legíveis, altura acompanha o nº de categorias */
  const w = 440, n = lab.length, rowH = n > 26 ? 12 : n > 18 ? 14 : 18, pl = 132, pr = 10, pt = 22, pb = 26;
  const H = pt + pb + n * rowH;
  const W = w - pl - pr;
  const mx = Math.max(1, ...ser.flatMap(s => s.v.map(x => Math.abs(x||0))));
  const fs = v => v>=1e6 ? nf(v/1e6,1)+' mi' : v>=1e3 ? Math.round(v/1e3)+' mil' : Math.round(v);
  const cut = (t, m) => { t = String(t); return t.length > m ? t.slice(0, m-1) + '…' : t; };
  let o = `<svg viewBox="0 0 ${w} ${H}" style="width:100%;height:auto;max-height:118mm" font-family="Arial" font-size="8.5"><rect x=".5" y=".5" width="${w-1}" height="${H-1}" fill="#fff" stroke="#d9d9d9"/>`;
  for (let i=0;i<=4;i++) {
    const x = pl + W*i/4;
    o += `<line x1="${x}" x2="${x}" y1="${pt}" y2="${pt+n*rowH}" stroke="#e4e4e4"/>`;
    o += `<text x="${x}" y="${pt-7}" text-anchor="middle" fill="#666" font-size="7.5">${fs(mx*i/4)}</text>`;
  }
  const bh = Math.min(6, (rowH*0.78)/ser.length);
  lab.forEach((l,i) => {
    const y = pt + i*rowH + rowH/2;
    ser.forEach((s,j) => {
      const v = s.v[i]||0, len = Math.abs(v)/mx*W;
      const yy = y - (ser.length*bh)/2 + j*bh;
      o += `<rect x="${pl}" y="${yy.toFixed(1)}" width="${len.toFixed(1)}" height="${(bh-0.6).toFixed(1)}" fill="${s.c}"/>`;
    });
    o += `<text x="${pl-4}" y="${(y+3).toFixed(1)}" text-anchor="end" fill="#333">${esc(cut(l, 23))}</text>`;
  });
  const lw = 96, lx = w/2 - (ser.length*lw)/2;
  ser.forEach((s,j) => {
    o += `<rect x="${lx+j*lw}" y="${H-17}" width="8" height="8" fill="${s.c}"/>`;
    o += `<text x="${lx+j*lw+12}" y="${H-9.5}" fill="#444" font-size="8">${esc(s.n)}</text>`;
  });
  return o + '</svg>';
}


function chartDonut(itens, titulo, opts) {
  opts = opts || {};
  const TAM = opts.tamanho || 220;
  const R   = TAM * 0.36;
  const SW  = TAM * 0.18;
  const C   = 2 * Math.PI * R;
  const abs = itens.map(x => ({ nome:x.nome, v:Math.abs(x.v||0) }));
  const total = abs.reduce((s,x)=>s+x.v, 0);
  if (!total) return '';
  abs.sort((a,b)=>b.v-a.v);
  const cores = opts.cores || [
    '#1b5e9e','#2f80ed','#56ccf2','#6fcf97','#27ae60','#f2c94c',
    '#f2994a','#eb5757','#9b51e0','#bb6bd9','#219653','#828282'
  ];

  let acc = 0, svg = `<svg viewBox="0 0 ${TAM} ${TAM}" width="${TAM}" height="${TAM}" style="flex-shrink:0" font-family="Arial">`;
  svg += `<circle cx="${TAM/2}" cy="${TAM/2}" r="${R}" fill="none" stroke="#eef1f5" stroke-width="${SW}"/>`;
  for (let i=0;i<abs.length;i++) {
    const it = abs[i];
    const frac = it.v / total;
    const len  = frac * C;
    const off  = -acc * C;
    const cor  = cores[i % cores.length];
    const gap  = abs.length > 1 ? Math.min(1.5, len * 0.02) : 0;
    svg += `<circle cx="${TAM/2}" cy="${TAM/2}" r="${R}" fill="none" stroke="${cor}" stroke-width="${SW}" stroke-dasharray="${Math.max(0,len-gap)} ${C - Math.max(0,len-gap)}" stroke-dashoffset="${off}" transform="rotate(-90 ${TAM/2} ${TAM/2})"/>`;
    acc += frac;
  }
  const totalF = total>=1e6 ? nf(total/1e6,1)+' mi' : total>=1e3 ? nf(total/1e3,0)+' mil' : nf(total,0);
  svg += `<text x="${TAM/2}" y="${TAM/2-2}" text-anchor="middle" font-size="${TAM*0.07}" font-weight="bold" fill="#1b5e9e">${totalF}</text>`;
  svg += `<text x="${TAM/2}" y="${TAM/2+TAM*0.07}" text-anchor="middle" font-size="${TAM*0.045}" fill="#666">${esc(titulo||'')}</text>`;
  svg += `</svg>`;

  let leg = `<table class="rt" style="flex:1;font-size:8pt"><thead><tr><th style="text-align:left">Rubrica</th><th style="width:80px">Valor</th><th style="width:50px">%</th></tr></thead><tbody>`;
  for (let i=0;i<abs.length;i++) {
    const it = abs[i];
    const pct = (it.v/total)*100;
    const cor = cores[i % cores.length];
    leg += `<tr><td style="text-align:left"><span style="display:inline-block;width:8px;height:8px;background:${cor};margin-right:4px;border-radius:2px"></span>${esc(it.nome)}</td><td>${F(it.v)}</td><td>${nf(pct,2)}%</td></tr>`;
  }
  leg += `<tr class="b"><td style="text-align:left">TOTAL</td><td>${F(total)}</td><td>100,00%</td></tr>`;
  leg += '</tbody></table>';

  return `<div class="donut-wrap" style="display:flex;align-items:flex-start;gap:14px;margin-bottom:4mm">${svg}${leg}</div>`;
}


/* ============================================================
   KIT VISUAL (v10): números contábeis, gráfico estilo Excel e rosca com legendas
   ============================================================ */
/* formato contábil do Excel: "-" à esquerda nos negativos, zero = "-" */
const AC = v => {
  if (v==null || Math.abs(v)<0.005) return '<span class="ac"><i></i><b>-</b></span>';
  const t = nf(Math.abs(ST.arr?Math.round(v):v), ST.arr?0:2);
  return `<span class="ac"><i>${v<0?'-':''}</i><b>${t}</b></span>`;
};
/* "R$" à esquerda, número à direita */
const RS = v => (v==null || Math.abs(v)<0.005)
  ? '<span class="ac"><i>R$</i><b>-</b></span>'
  : `<span class="ac"><i>R$</i><b>${nf(ST.arr?Math.round(v):v, ST.arr?0:2)}</b></span>`;

const PAL_XL = ['#4472c4','#ed7d31','#a5a5a5','#ffc000','#5b9bd5','#70ad47','#264478','#9e480e','#636363','#997300','#255e91','#43682b','#698ed0','#f1975a','#b7b7b7'];

/* colunas agrupadas, visual do Excel. ser: [{n, v:[12], c, g:[topo,base] (degradê opcional)}] */
function chartXL(lab, ser, titulo, pref, opt) {
  pref = pref || ''; opt = opt || {};
  if (!ser.some(s => s.v && s.v.some(v => Math.abs(v||0) > 0.004))) return '';
  const tab = !!opt.tabela;                       // tabela de valores sob o gráfico (como o modelo)
  const w=opt.w||560, pl=pref?104:84, pr=12, pt=36, W=w-pl-pr, H=tab?170:(opt.h?opt.h-76:159), rowT=11.5;
  const h = tab ? pt + H + 20 + ser.length*rowT + 8 : (opt.h||235);
  const mx = Math.max(1, ...ser.flatMap(s => s.v.map(x => x||0)));
  const raw = mx/5, pw = Math.pow(10, Math.floor(Math.log10(raw))), f = [1,2,2.5,5,10].find(k => k*pw >= raw), step = f*pw;
  const n = Math.max(1, Math.ceil(mx/step));
  const uid = 'g' + Math.random().toString(36).slice(2,7);
  let defs = '';
  ser.forEach((s,j) => { if (s.g) defs += `<linearGradient id="${uid}${j}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${s.g[0]}"/><stop offset="1" stop-color="${s.g[1]}"/></linearGradient>`; });
  let o = `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto" font-family="Arial" font-size="9"><defs>${defs}</defs><rect x=".5" y=".5" width="${w-1}" height="${h-1}" fill="#fff" stroke="#d9d9d9"/>`;
  o += `<text x="${w/2}" y="21" text-anchor="middle" font-size="13" fill="#595959">${esc(titulo||'')}</text>`;
  for (let i=0;i<=n;i++) { const y = pt+H-H*i/n; o += `<line x1="${pl}" x2="${w-pr}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#d9d9d9"/><text x="${pl-5}" y="${(y+3).toFixed(1)}" text-anchor="end" fill="#595959">${i?pref+nf(step*i,2):'-'}</text>`; }
  const g = W/lab.length, bw = Math.min(g*(tab?0.34:0.27), 20, g*0.85/(ser.length*1.2-0.2)), cl = bw*ser.length + bw*0.2*(ser.length-1), top = step*n;
  const short = v => !v || Math.abs(v) < 0.005 ? '-' : (v>=1e6 ? nf(v/1e6,2)+' mi' : v>=1e3 ? nf(v/1e3,1)+' mil' : nf(v,0));
  const yMes = pt + H + 13;
  if (tab) o += `<rect x="${pl-1}" y="${pt+H+3}" width="${W+1}" height="${16 + ser.length*rowT}" fill="none" stroke="#d9d9d9"/>`;
  lab.forEach((l,i) => {
    ser.forEach((s,j) => {
      const v = Math.max(0, s.v[i]||0), bh = H*v/top, x = pl + i*g + (g-cl)/2 + j*bw*1.2;
      o += `<rect x="${x.toFixed(1)}" y="${(pt+H-bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" fill="${s.g?`url(#${uid}${j})`:s.c}"/>`;
    });
    o += `<text x="${(pl+i*g+g/2).toFixed(1)}" y="${yMes}" text-anchor="middle" fill="#595959">${String(l).toLowerCase()}</text>`;
    if (tab) ser.forEach((s,j) => { o += `<text x="${(pl+i*g+g/2).toFixed(1)}" y="${(yMes + 12 + j*rowT).toFixed(1)}" text-anchor="middle" font-size="6.4" fill="#595959">${short(s.v[i]||0)}</text>`; });
  });
  if (tab) ser.forEach((s,j) => { o += `<rect x="${pl-36}" y="${(yMes + 4.5 + j*rowT).toFixed(1)}" width="7" height="7" fill="${s.g?s.g[0]:s.c}"/><text x="${pl-26}" y="${(yMes + 11 + j*rowT).toFixed(1)}" font-size="7.5" fill="#595959">${esc(s.n)}</text>`; });
  else {
    const lx = w/2 - (ser.length*56)/2;
    ser.forEach((s,j) => { o += `<rect x="${lx+j*56}" y="${h-14}" width="8" height="8" fill="${s.g?s.g[0]:s.c}"/><text x="${lx+j*56+12}" y="${h-6}" fill="#595959">${esc(s.n)}</text>`; });
  }
  return o + '</svg>';
}

/* rosca com rótulos em balões e legenda em 3 colunas (como o gráfico do Excel).
   itens: [{nome, v}]  (negativos entram pela magnitude, com % negativo) */
function donutXL(itens, cores) {
  cores = cores || PAL_XL;
  const tot = itens.reduce((s,x) => s + Math.abs(x.v||0), 0);
  if (!tot) return '';
  const W=900, H=470, cx=450, cy=235, Ro=170, Ri=140, bw=150;
  const pt = (R,ang) => [cx + R*Math.sin(ang), cy - R*Math.cos(ang)];
  const wrap = (t, max) => { const out=[]; let l=''; for (const p of String(t).split(' ')) { if ((l+' '+p).trim().length > max) { out.push(l.trim()); l = p; } else l = (l+' '+p).trim(); } if (l) out.push(l); return out; };
  let acc = 0, o = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:98mm" font-family="Arial" font-size="11">`, L = [];
  itens.forEach((it,i) => {
    const fr = Math.abs(it.v||0)/tot; if (!fr) return;
    const a0 = acc*2*Math.PI, a1 = (acc+fr)*2*Math.PI, mid = (a0+a1)/2; acc += fr;
    const [x0,y0] = pt(Ro,a0), [x1,y1] = pt(Ro,a1), [x2,y2] = pt(Ri,a1), [x3,y3] = pt(Ri,a0), big = (a1-a0) > Math.PI ? 1 : 0, c = cores[i % cores.length];
    o += `<path d="M${x0.toFixed(1)},${y0.toFixed(1)} A${Ro},${Ro} 0 ${big} 1 ${x1.toFixed(1)},${y1.toFixed(1)} L${x2.toFixed(1)},${y2.toFixed(1)} A${Ri},${Ri} 0 ${big} 0 ${x3.toFixed(1)},${y3.toFixed(1)} Z" fill="${c}" fill-opacity=".78" stroke="${c}"/>`;
    L.push({ mid, side: Math.sin(mid) >= 0 ? 1 : -1, lines: wrap(it.nome, 21), pct: Math.round((it.v<0?-1:1)*fr*100)+'%', y: cy - (Ro+34)*Math.cos(mid) });
  });
  for (const side of [1,-1]) {
    const A = L.filter(l => l.side === side).sort((p,q) => p.y - q.y);
    A.forEach(l => { l.h = 14*(l.lines.length+1) + 8; });
    let prev = -1e9; A.forEach(l => { l.y = Math.max(l.y - l.h/2, prev + 6); prev = l.y + l.h; });
    let lim = H - 6; for (let k=A.length-1; k>=0; k--) { if (A[k].y + A[k].h > lim) A[k].y = lim - A[k].h; lim = A[k].y - 6; }
    A.forEach(l => {
      const x = side === 1 ? cx+Ro+70 : cx-Ro-70-bw, [px,py] = pt(Ro, l.mid), ex = side === 1 ? x : x+bw;
      o += `<polyline points="${px.toFixed(1)},${py.toFixed(1)} ${ex},${(l.y+l.h/2).toFixed(1)}" fill="none" stroke="#a6a6a6"/>`;
      o += `<rect x="${x}" y="${l.y.toFixed(1)}" width="${bw}" height="${l.h}" fill="#fff" stroke="#bfbfbf"/>`;
      l.lines.concat([l.pct]).forEach((t,k) => { o += `<text x="${x+bw/2}" y="${(l.y+16+k*14).toFixed(1)}" text-anchor="middle" fill="#595959">${esc(t)}</text>`; });
    });
  }
  o += '</svg>';
  const leg = '<div class="dlg">' + itens.map((it,i) => `<div><span class="q" style="background:${cores[i%cores.length]};opacity:.78"></span>${esc(it.nome)}</div>`).join('') + '</div>';
  return o + leg;
}

/* ============================================================
   Funções Auxiliares de Validação
   ============================================================ */
function temValorLinhas(linhas) {
  if (!linhas || !linhas.length) return false;
  for (const l of linhas) {
    if (!l || !l.c) continue;
    for (const cel of l.c) {
      const s = String(cel).replace(/<[^>]+>/g,'').replace(/&nbsp;/gi,' ').replace(/R\$/g,'').replace(/%/g,'').trim();
      if (!s || s === '–' || s === '-' || s === '—') continue;
      const n = parseFloat(s.replace(/\./g,'').replace(',','.'));
      if (!isNaN(n) && Math.abs(n) > 0.004) return true;
    }
  }
  return false;
}

function htmlTemValor(html) {
  const txt = String(html||'').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&[a-z]+;/gi, ' ').replace(/\s+/g, ' ').trim();
  if (!txt) return false;
  const re = /(?:R\$\s*)?(-?\d{1,3}(?:\.\d{3})*(?:,\d+)?|-?\d+(?:[.,]\d+)?)/g;
  let m;
  while ((m = re.exec(txt))) {
    const bruto = m[1].replace(/\./g,'').replace(',', '.');
    const n = parseFloat(bruto);
    if (isNaN(n)) continue;
    if (Number.isInteger(n) && n >= 1900 && n <= 2100) continue;
    if (Math.abs(n) > 0.004) return true;
  }
  return false;
}

/* ============================================================
   Aviso "gerando" (overlay com barra de progresso)
   ============================================================ */
const OVL = {
  abrir(t) {
    this.fechar();
    const d = document.createElement('div'); d.id = 'ovl'; d.className = 'ovl np';
    d.innerHTML = '<div class="bx"><div class="tt" id="ovlt"></div><div class="trk"><div class="fil ind" id="ovlf"></div></div><div class="pc" id="ovlp"></div></div>';
    document.body.appendChild(d);
    this.set(t || 'Gerando relatório…', null);
  },
  set(t, p) {
    const a = $('ovlt'), f = $('ovlf'), c = $('ovlp'); if (!a) return;
    a.textContent = t;
    if (p == null) { f.classList.add('ind'); f.style.width = ''; c.textContent = ''; }
    else { f.classList.remove('ind'); f.style.width = Math.max(2, Math.min(100, p)) + '%'; c.textContent = Math.round(p) + '%'; }
  },
  fechar() { const d = $('ovl'); if (d) d.remove(); }
};
/* atualiza o aviso e cede o controle ao navegador para repintar */
const tick = async (t, p) => { OVL.set(t, p); await new Promise(r => setTimeout(r, 25)); };

/* ============================================================
   Consolidado configurável (relatórios incluídos + ordem), salvo no navegador
   def.consolidado = { chave, modo:'visao'|'relatorio', itens:[{id, rotulo, padrao, unico}] }
   ============================================================ */
const NOME_VISAO = { ft01:'Recurso Próprio', outras:'Outras Fontes', consolidado:'Consolidado' };
const CONSOL = {
  def: null,
  chave() { try { return 'sist_orc_consol_' + (this.def && this.def.chave || 'x'); } catch(e){ return 'sist_orc_consol_x'; } },
  padrao() {
    const d = this.def || { itens: [] };
    return { ordem: (d.itens||[]).map(i=>i.id), on: (d.itens||[]).filter(i=>i.padrao!==false).map(i=>i.id), modo: d.modo || 'visao' };
  },
  estado() {
    const d = this.def || { itens: [] };
    const ids = (d.itens||[]).map(i=>i.id);
    let s; try { s = lsGet(this.chave()) || {}; } catch(e){ s = {}; }
    if (Array.isArray(s)) s = { ordem: s };
    const ordem = (Array.isArray(s.ordem) ? s.ordem : []).filter(i => ids.includes(i));
    ids.forEach(i => { if (!ordem.includes(i)) ordem.push(i); });
    const on = Array.isArray(s.on) ? s.on.filter(i => ids.includes(i)) : this.padrao().on;
    return { ordem, on, modo: s.modo || d.modo || 'visao' };
  },
  sel() {
    try {
      const e = this.estado();
      return { ids: e.ordem.filter(i => e.on.includes(i)), modo: e.modo };
    } catch(err) {
      console.error('[CONSOL.sel]', err);
      return { ids: [], modo: 'visao' };
    }
  },
  rotulo() {
    const el = $('rconsn');
    if (!el) return;
    try {
      const d = this.def || { itens: [] };
      const s = this.sel();
      el.textContent = s.ids.length + '/' + (d.itens||[]).length;
    } catch(err) {
      console.error('[CONSOL.rotulo]', err);
      el.textContent = '?';
    }
  },
  abrir() {
    try {
      const d = this.def || { itens: [] };
      if (!d.itens || !d.itens.length) {
        alert('Nenhum relatório disponível para o consolidado.');
        return;
      }
      const e = this.estado();
      let ordem = [...e.ordem];
      let on = new Set(e.on);
      let modo = e.modo;
      const rot = id => {
        const it = (d.itens||[]).find(x => x.id === id);
        return it ? it.rotulo : id;
      };

      // Remove modal anterior, se houver
      const antigo = document.getElementById('cmodal');
      if (antigo) antigo.remove();

      const m = document.createElement('div');
      m.className = 'ovl';
      m.id = 'cmodal';

      const draw = () => {
        m.innerHTML = `<div class="bx cm">
          <div class="tt">Relatórios que compõem o consolidado</div>
          <p class="sm">Marque o que entra e use ▲ ▼ para definir a ordem. A configuração fica salva neste navegador.</p>
          <div class="lst">
            ${ordem.map((id,i)=>`
              <div class="it">
                <label><input type="checkbox" data-id="${ea(id)}" ${on.has(id)?'checked':''}> ${esc(rot(id))}</label>
                <span>
                  <button data-up="${i}" ${i?'':'disabled'}>▲</button>
                  <button data-dn="${i}" ${i<ordem.length-1?'':'disabled'}>▼</button>
                </span>
              </div>`).join('')}
          </div>
          <div class="md"><b>Organizar por:</b><br>
            <label><input type="radio" name="cmo" value="visao" ${modo==='visao'?'checked':''}> Visão — Recurso Próprio, depois Outras Fontes, depois Consolidado; cada uma com os relatórios na ordem acima</label><br>
            <label><input type="radio" name="cmo" value="relatorio" ${modo==='relatorio'?'checked':''}> Relatório — cada relatório com as suas visões em sequência</label>
          </div>
          <div class="ac2">
            <button id="cmPad">Restaurar padrão</button>
            <span style="flex:1"></span>
            <button id="cmCan">Cancelar</button>
            <button id="cmOk">Salvar</button>
            <button class="p" id="cmGo">Salvar e gerar</button>
          </div>
        </div>`;
        m.querySelectorAll('[data-id]').forEach(c => c.onchange = () => { c.checked ? on.add(c.dataset.id) : on.delete(c.dataset.id); });
        m.querySelectorAll('[name=cmo]').forEach(r => r.onchange = () => { modo = r.value; });
        m.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { const i = +b.dataset.up; [ordem[i-1], ordem[i]] = [ordem[i], ordem[i-1]]; draw(); });
        m.querySelectorAll('[data-dn]').forEach(b => b.onclick = () => { const i = +b.dataset.dn; [ordem[i+1], ordem[i]] = [ordem[i], ordem[i+1]]; draw(); });
        const btnPad = m.querySelector('#cmPad');
        if (btnPad) btnPad.onclick = () => { const p = this.padrao(); ordem = [...p.ordem]; on = new Set(p.on); modo = p.modo; draw(); };
        const btnCan = m.querySelector('#cmCan');
        if (btnCan) btnCan.onclick = () => m.remove();
        const salvar = () => {
          try { lsSet(this.chave(), { ordem, on:[...on], modo }); } catch(err) { console.error(err); }
          this.rotulo();
          m.remove();
        };
        const btnOk = m.querySelector('#cmOk');
        if (btnOk) btnOk.onclick = salvar;
        const btnGo = m.querySelector('#cmGo');
        if (btnGo) btnGo.onclick = () => { salvar(); const g = document.getElementById('rgo'); if (g) g.click(); };
      };

      draw();
      document.body.appendChild(m);
    } catch(err) {
      console.error('[CONSOL.abrir] Falha ao abrir modal:', err);
      alert('Erro ao abrir a janela de relatórios: ' + err.message);
    }
  }
};

/* percorre os relatórios escolhidos, na ordem, chamando fn(id, visao) — itens "unico" recebem a lista de visões de uma vez */
async function consolidar(visoes, fn) {
  const c = CONSOL.sel(), d = CONSOL.def || { itens: [] };
  if (!c.ids.length) { aviso('Nenhum relatório selecionado no consolidado.'); return; }
  const item = id => (d.itens||[]).find(i => i.id === id) || { rotulo: id };
  const passos = [];
  if (c.modo === 'relatorio') {
    for (const id of c.ids) { if (item(id).unico) passos.push([id, visoes]); else for (const v of visoes) passos.push([id, v]); }
  } else {
    const feitos = new Set();
    for (const v of visoes) for (const id of c.ids) {
      if (item(id).unico) { if (!feitos.has(id)) { feitos.add(id); passos.push([id, visoes]); } }
      else passos.push([id, v]);
    }
  }
  for (let i = 0; i < passos.length; i++) {
    const [id, v] = passos[i];
    await tick(`${item(id).rotulo}${typeof v === 'string' ? ' — ' + NOME_VISAO[v] : ''} (${i+1}/${passos.length})`, 5 + 85*i/passos.length);
    fn(id, v);
  }
}

/* ============================================================
   iniciarRelatorio
   ============================================================ */
async function iniciarRelatorio(def) {
  document.title = def.titulo;
  ST.tema = def.tema || '';
  document.head.insertAdjacentHTML('beforeend', '<style>body{margin:0;background:#e9ecef}'+REL_CSS+'</style>');
  document.body.insertAdjacentHTML('afterbegin', `<div class="bar np"><a href="../sistema.html">← Sistema</a><b>${esc(def.titulo)}</b>
    Ano <input id="ra" type="number"> Mês <select id="rm">${MESES.map((m,i)=>`<option value="${i+1}">${m}</option>`).join('')}</select>
    Entidade <input id="re" placeholder="Nome do município (capa)" style="width:240px">
    <label><input type="checkbox" id="rar"> sem centavos</label>
    <label title="Reduz o tamanho das tabelas e remove quebras duras — permite 2+ tabelas por página"><input type="checkbox" id="rcompacto"> compacto</label>
    ${def.consolidado ? '<button id="rcons" title="Escolher quais relatórios entram no consolidado e em que ordem">⚙ Relatórios do consolidado (<span id="rconsn"></span>)</button>' : ''}
    ${(def.opcoes||[]).map(o=>`<label><input type="checkbox" id="${o.id}" ${o.padrao?'checked':''}> ${esc(o.rotulo)}</label>`).join('')}
    <button class="p" id="rgo">Gerar</button>
    <button id="rrec" title="Recarrega a base do IndexedDB">Recarregar base</button>
    <button id="rimp">Imprimir / PDF</button>
    <button id="rdl">Baixar .html</button>
    <span id="rbase" style="font-size:11px;color:#666"></span>
    <span class="msg" id="rmsg"></span></div><div id="rp"></div>`);
  const msg = t => { const el = $('rmsg'); if (el) el.textContent = t || ''; };
  const atualizarRotuloBase = () => {
    const el = $('rbase'); if (!el) return;
    const u = CTX.base && CTX.base.atualizado_em;
    const n = CTX.base && CTX.base.per ? Object.keys(CTX.base.per).length : 0;
    el.textContent = u ? `base: ${n} período(s), atualizada em ${u.slice(0,16).replace('T',' ')}` : 'base: vazia';
    el.style.color = (CTX.base && CTX.base.atualizado_em) ? '#555' : '#b3261e';
  };
  const recarregar = async () => {
    await carregarDados();
    atualizarRotuloBase();
    msg('Base recarregada do IndexedDB.');
  };
  $('rrec').onclick = recarregar;
  
  if (def.consolidado) {
    CONSOL.def = def.consolidado;
    setTimeout(() => {
      const btn = $('rcons');
      if (btn) btn.onclick = () => CONSOL.abrir();
      CONSOL.rotulo();
    }, 0);
  }

  const aplicarCompacto = () => { document.body.classList.toggle('compacto', !!($('rcompacto') && $('rcompacto').checked)); };
  $('rcompacto').onchange = () => { aplicarCompacto(); if (ST.pgs.length) { $('rgo').click(); } };

  const gerarRel = async () => {
    const a = +$('ra').value, M = +$('rm').value;
    if (!a || !M || !CTX.base) { msg('Escolha ano e mês.'); return; }
    CTX.a = a; CTX.P = a-1; CTX.M = M;
    ST.ent = $('re').value.trim();
    localStorage.setItem(LS.ent, ST.ent);
    ST.arr = $('rar').checked;
    ST.pgs = []; ST.avisos = [];
    ST.sub = `${def.titulo} - ${MC[M-1]}/${a}`;
    msg('');
    aplicarCompacto();
    try {
      await tick('Lendo a base e calculando…', null);
      await def.gerar({ a, P:a-1, M, opt:id => !!($(id) && $(id).checked) });
      await tick('Montando as páginas…', 90);
    } catch(e) {
      console.error(e);
      $('rp').innerHTML = `<div style="padding:16px;font:13px monospace;color:#b3261e;white-space:pre-wrap"><b>Erro ao gerar relatório:</b> ${esc(e.message)}\n\n${esc(e.stack||'')}</div>`;
      return msg('Erro: '+e.message);
    }
    if (!ST.pgs.length) {
      $('rp').innerHTML = `<div style="padding:16px;font:13px system-ui;color:#666">Nenhuma página foi gerada. Verifique se pelo menos uma opção está marcada (ou se há dados no período).</div>`;
      return msg('Nenhuma página gerada.');
    }
    $('rp').innerHTML = ST.pgs.map((s,i)=>s.replace('@@',i+1)).join('');

    /* [CORRIGIDO] Auto-zoom universal, com piso legível (0.65).
       Antes: pulava .t-rec e descia até 0.40 → tabela minúscula/amassada.
       Agora: reduz até 0.65 se precisar; se ainda estourar, avisa. */
    if (!document.body.classList.contains('compacto')) {
      const pgs = [...document.querySelectorAll('#rp .pg')];
      for (let k = 0; k < pgs.length; k++) {
        const pg = pgs[k], i = pg.querySelector('.in');
        if (!i || i.classList.contains('cv') || pg.classList.contains('zfix')) continue;   /* zfix: página com zoom fixo próprio (ex.: Resumo/Variação de receitas) */
        if (k % 3 === 0) await tick(`Ajustando páginas (${k+1}/${pgs.length})…`, 90 + 10*k/pgs.length);
        /* v14: mede a altura natural (zoom 1) uma única vez e calcula o zoom exato.
           O laço antigo olhava scrollHeight COM zoom aplicado no próprio .in, que não diminui
           → sempre caía no piso e/ou não garantia que coubesse. */
        i.style.zoom = 1;
        const nat = i.scrollHeight, disp = pg.clientHeight - 26;
        let z = nat > disp ? Math.floor(disp / nat * 100) / 100 : 1;
        z = Math.max(0.45, z);
        if (z < 1) i.style.zoom = z.toFixed(2);
        if (nat * z > disp + 1) aviso(`${ST.sub}: conteúdo ainda ultrapassa a página após zoom mínimo.`);
      }
    }
    msg(ST.pgs.length+' página(s) A4 paisagem'+(ST.avisos.length?' · ⚠ '+ST.avisos.join(' · '):''));
  };
  $('rgo').onclick = async () => {
    if ($('rgo').disabled) return;
    $('rgo').disabled = true;
    OVL.abrir('Gerando relatório…');
    try { await gerarRel(); }
    catch(e) { console.error(e); msg('Erro: ' + e.message); }
    finally { OVL.fechar(); $('rgo').disabled = false; }
  };
  $('rimp').onclick = () => window.print();
  $('rdl').onclick = () => {
    const pgs = [...document.querySelectorAll('#rp .pg')].map(x=>x.outerHTML).join('');
    if (!pgs) return msg('Gere o relatório primeiro.');
    const compacto = document.body.classList.contains('compacto');
    const s = '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>'+esc(ST.sub)+'</title><style>body{margin:0;background:#eee;padding:10px}'+REL_CSS+'</style></head><body class="'+(compacto?'compacto':'')+'"><div id="rp">'+pgs+'</div></body></html>';
    const u = URL.createObjectURL(new Blob([s],{type:'text/html'})), l = document.createElement('a');
    l.href = u; l.download = ST.sub.replace(/[^\w]+/g,'_')+'.html'; l.click(); URL.revokeObjectURL(u);
  };

  const ok = await carregarDados();
  atualizarRotuloBase();
  if (!ok) {
    $('rp').innerHTML = `<div style="padding:16px;font:14px system-ui"><p><b>Não encontrei a base neste navegador.</b> Abra pelo mesmo endereço do sistema ou carregue os arquivos:</p><p>configuracao.json <input type="file" id="fc" accept=".json"> base.json <input type="file" id="fb" accept=".json"></p></div>`;
    const ler = (id,k) => $(id).onchange = async e => { CTX[k] = JSON.parse(await e.target.files[0].text()); if (CTX.cfg && CTX.base && CTX.base.per) iniciarCampos(); };
    ler('fc','cfg'); ler('fb','base'); return;
  }
  if (location.protocol === 'file:') {
    document.querySelector('.bar').insertAdjacentHTML('beforeend', '<span style="color:#b3261e;font-size:12px">⚠ Abra pelo servidor HTTP (não file://), senão o IndexedDB fica isolado.</span>');
  }
  try {
    const bc = new BroadcastChannel('sist_orc');
    bc.onmessage = (ev) => {
      if (ev.data && ev.data.tipo === 'base_atualizada') {
        carregarDados().then(() => { atualizarRotuloBase(); msg('Base atualizada externamente. Clique em Gerar.'); });
      }
    };
  } catch(e) {}
  iniciarCampos();
  function iniciarCampos() {
    const an = anosPadrao(); $('ra').value = an.vigente;
    $('rm').value = ultimoMes('desp', an.vigente) || ultimoMes('rec', an.vigente) || 1;
    $('re').value = localStorage.getItem(LS.ent) || '';
    $('rp').innerHTML = '<p style="padding:16px;font:14px system-ui;color:#555">Escolha o ano e o mês e clique em <b>Gerar</b>.</p>';
  }
}
