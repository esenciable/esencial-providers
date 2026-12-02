// Local logic verification (the real playback test happens in Nuvio on-device).
// Parte 1: selftest determinista del filtro del dueño (S1) contra lib/flat-prelude.js (sin red).
// Parte 2: casos en vivo contra los dist de los proveedores que quedan.
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
const require = createRequire(import.meta.url);

let selftestFailures = 0;
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) { selftestFailures++; console.log(`FAIL ${name}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`); }
  else console.log(`ok   ${name}`);
}
console.log('--- selftest filtro del dueño (S1, offline) ---');
const prelude = require('./lib/flat-prelude.js');
const ownerOpts = prelude.flatOwnerRankOptions();
const OWNER_STREAMS = [
  { title: 'Latino - Uqload 1080p', url: 'https://strm5.uqload.vc/abc.m3u8', quality: '1080p' },
  { title: 'Castellano - Uqload 720p', url: 'https://strm2.uqload.vc/def.m3u8', quality: '720p' },
  { title: 'Subtitulado - Uqload 720p', url: 'https://strm3.uqload.vc/ghi.m3u8', quality: '720p' },
  { title: 'Latino - Vimeos 720p', url: 'https://p4.vimeos.zip/vod.m3u8', quality: '720p' },
  { title: 'Latino - GoodStream 720p', url: 'https://hls2.goodstream.one/lol.m3u8', quality: '720p' },
  { title: 'Servidor 1080p', url: 'https://cdn.ejemplo.org/video/master.m3u8', quality: '1080p' },
  { title: 'Servidor 480p', url: 'https://cdn2.ejemplo.org/video/sd.m3u8', quality: '480p' },
  { title: 'Latino - VOE 720p', url: 'https://voe.sx/e/xyz', quality: '720p' },
];
check('surviving titles', prelude.flatRankStreams(OWNER_STREAMS, ownerOpts).map(s => s.title), [
  'Latino - Uqload 1080p',
  'Latino - Vimeos 720p',
  'Online 1080p',
]);
const many = [];
for (let i = 0; i < 9; i++) many.push({ title: 'Latino - Uqload 720p', url: 'https://uqload.io/v' + i + '.m3u8', quality: '720p' });
check('limit 4', prelude.flatRankStreams(many, ownerOpts).length, 4);
check('unlabeled kept', prelude.flatRankStreams([
  { title: 'Servidor HD', url: 'https://cdn.ejemplo.org/video/master.m3u8', quality: 'HD' },
], ownerOpts).length, 1);
check('latino before unlabeled', prelude.flatRankStreams([
  { title: 'Servidor 1080p', url: 'https://cdn.ejemplo.org/video/master.m3u8', quality: '1080p' },
  { title: 'Latino - Uqload 720p', url: 'https://strm5.uqload.vc/abc.m3u8', quality: '720p' },
], ownerOpts).map(s => s.title), ['Latino - Uqload 720p', 'Online 1080p']);
check('default limit unchanged', prelude.flatRankStreams(many).length, 9);

console.log('--- selftest flatResolveVimeos configurable (hackstore-plain, offline) ---');
// Stub de fetch: el resolver debe seguir enviando el referer de LaMovie por defecto y aceptar
// el referer/Accept propios de HackStore (el standalone providers/hackstore-plain.js usa
// Referer https://vimeos.net/ + Accept text/html y se queda con el PRIMER master m3u8,
// sin el bucle de reintento por el parámetro i que usa LaMovie).
{
  const realFetch = globalThis.fetch;
  const MASTER = 'https://s14.vimeos.net/hls2/03/00000/4300knyazv7g_,n,h,.urlset/master.m3u8?t=x&s=1&e=2&v=3';
  const HTML_I03 = '<html>file:"' + MASTER + '&i=0.3&sp=0"</html>';
  const HTML_I00 = '<html>file:"' + MASTER + '&i=0.0&sp=0"</html>';
  let calls = [];
  const stub = (html) => {
    calls = [];
    globalThis.fetch = (url, init) => {
      calls.push({ url, headers: (init && init.headers) || {} });
      return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(html) });
    };
  };
  try {
    stub(HTML_I00);
    const def00 = await prelude.flatResolveVimeos('https://vimeos.net/embed-x.html');
    check('vimeos default: referer LaMovie intacto', calls[0].headers.Referer, 'https://lamovie.org/');
    check('vimeos default: Accept-Language intacto', calls[0].headers['Accept-Language'], 'es-MX,es;q=0.9');
    check('vimeos default: master i=0.0 al primer fetch', [def00 && def00.url, calls.length], [MASTER + '&i=0.0&sp=0', 1]);

    stub(HTML_I03);
    const def03 = await prelude.flatResolveVimeos('https://vimeos.net/embed-x.html');
    check('vimeos default: i=0.3 reintenta y se agota (3 fetchs, null)', [def03, calls.length], [null, 3]);

    stub(HTML_I03);
    const hs = await prelude.flatResolveVimeos('https://vimeos.net/embed-x.html', { referer: 'https://vimeos.net/', accept: 'text/html', firstMatch: true });
    check('vimeos hackstore: referer propio', calls[0].headers.Referer, 'https://vimeos.net/');
    check('vimeos hackstore: Accept text/html', calls[0].headers.Accept, 'text/html');
    check('vimeos hackstore: primer master i=0.3 al primer fetch', [hs && hs.url, calls.length], [MASTER + '&i=0.3&sp=0', 1]);
  } finally {
    globalThis.fetch = realFetch;
  }
}

console.log('--- selftest magisSelectCandidate (regla de aceptación de candidatos, offline) ---');
// Carga el núcleo real (lib/flat-magis-core.js) vía el puente de pruebas: el test no puede
// desincronizarse de lo que corre en el dist (mismo archivo que concatena build.cjs).
// flatStr vive en el prelude (no exportado); el núcleo la resuelve como global en Node.
const magisCore = require('./lib/flat-magis-core.js');
globalThis.flatStr = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const select = magisCore.magisSelectCandidate;
{
  // Datos reales observados en el portal (búsqueda "Dunas", incidente Dune 1984 -> Tuareg).
  const TUAREGS = { type: 'movie', contentId: '947BBBB6BDC24DA6B5D6405C9399BC78', name: 'Tuaregs, los guerreros de las dunas', programType: 'movie', releaseTime: '2013-08-03', score: 5 };
  const DUNA_2021 = { type: 'movie', contentId: 'DUNA2021', name: 'Duna', programType: 'movie', releaseTime: '2021-10-22', score: 8.2 };
  const movie = (name, year, score, id) => ({ type: 'movie', contentId: id || name, name, programType: 'movie', releaseTime: year, score });
  // 1. El bug reportado: un candidato débil y único NO se acepta a ciegas (year 1984 vs 2013).
  check('dunas 1984 no acepta Tuareg (year)', select([TUAREGS], 'Dunas', false, '1984'), null);
  // 2. Con año conocido, gana el candidato del año correcto aunque el portal puntúe menos.
  check('duna 2021 gana por año', select([TUAREGS, DUNA_2021], 'Duna', false, '2021')?.contentId, 'DUNA2021');
  // 3. Cobertura mínima: compartir una palabra de un título de dos no es match
  //    (magisTokens solo cuenta tokens de 3+ chars, así que el par debe tener dos tokens reales).
  check('cobertura mínima rechaza match parcial', select([movie('Mad', '2015-05-14', 9)], 'Mad Max', false, null), null);
  check('cobertura completa acepta', select([movie('El Padrino', '1972-03-15', 9)], 'El Padrino', false, '1972')?.contentId, 'El Padrino');
  // 4. Desempate por el score del portal entre candidatos que pasan.
  const weakPortal = movie('Duna', '2021-10-22', 5, 'WEAK');
  const strongPortal = movie('Duna', '2021-10-22', 8.2, 'STRONG');
  check('desempate por score del portal', select([weakPortal, strongPortal], 'Duna', false, '2021')?.contentId, 'STRONG');
  // 5. Tolerancia de año ±1 (drift de fecha de estreno).
  check('tolerancia de año ±1', select([movie('Otra', '2022-01-05', 5, 'OTRA')], 'Otra', false, '2021')?.contentId, 'OTRA');
  check('año fuera de ±1 rechaza', select([movie('Otra', '2023-01-05', 5, 'OTRA')], 'Otra', false, '2021'), null);
  // 6. Sin año no se bloquea: candidato sin releaseTime verificable pasa si el nombre cubre.
  check('sin releaseTime no rechaza por año', select([{ type: 'movie', contentId: 'SINFECHA', name: 'Duna', programType: 'movie', score: 5 }], 'Duna', false, '2021')?.contentId, 'SINFECHA');
  // 7. Filtro programType y contentId siguen mandando (comportamiento que ya estaba bien).
  const bb = { type: 'teleplay', contentId: 'BB', name: 'Breaking Bad', programType: 'series', releaseTime: '2008-01-20', score: 9 };
  const camino = { type: 'movie', contentId: 'CAMINO', name: 'El Camino: A Breaking Bad Movie', programType: 'movie', releaseTime: '2019-10-11', score: 9.5 };
  check('serie: filtra programa y elige la serie', select([camino, bb], 'Breaking Bad', true, '2008')?.contentId, 'BB');
  check('sin contentId se descarta', select([{ type: 'movie', contentId: '', name: 'Duna', programType: 'movie', releaseTime: '2021-10-22', score: 9 }], 'Duna', false, '2021'), null);
  // 8. Ranking por año: entre candidatos que pasan, el de año EXACTO gana al de score más alto
  //    (el portal lista cada temporada como entrada propia: Breaking Bad T1 2008 vs T2 2009).
  const t1 = { type: 'teleplay', contentId: 'BB_T1', name: 'Breaking Bad T1', programType: 'teleplay', releaseTime: '2008-01-20', score: 8.8 };
  const t2 = { type: 'teleplay', contentId: 'BB_T2', name: 'Breaking Bad T2', programType: 'teleplay', releaseTime: '2009-03-08', score: 9.5 };
  check('año exacto gana al score más alto (temporadas)', select([t2, t1], 'Breaking Bad', true, '2008')?.contentId, 'BB_T1');
  check('sin año verificable queda al final del ranking', select([t2, t1, { type: 'teleplay', contentId: 'BB_T0', name: 'Breaking Bad T0', programType: 'teleplay', score: 9.9 }], 'Breaking Bad', true, '2008')?.contentId, 'BB_T1');
}

console.log('--- selftest lógica de temporadas de Magis (offline) ---');
// Bug del dueño: Ted Lasso S2E1 reproducía S1E1 — la temporada se ignoraba y todo capítulo
// resolvía dentro de la que ya se había pedido. La lógica debe espejar al addon de referencia
// (kino-light-addon/src/magis/provider.ts): sameSeasonSeriesList dice qué temporada ES este
// detalle y qué contentId tiene la pedida; sin destino y sin poder identificar la actual,
// NADA (mejor sin stream que el capítulo de otra temporada). Datos con la forma del portal:
// el detalle de una temporada trae simpleProgramList de ESA temporada; una serie de una sola
// temporada manda la lista de temporadas VACÍA ("es la 1", no "no sé").
{
  const season = (n, id) => ({ seasonNumber: n, contentId: id });
  const ep = (n, id) => ({ seriesNumber: n, contentId: id });
  const detailFor = (seasons, episodes) => ({ assetData: { sameSeasonSeriesList: seasons, simpleProgramList: episodes } });
  const TED_S1 = detailFor([season(1, 'TED_S1'), season(2, 'TED_S2'), season(3, 'TED_S3')], [ep(1, 'S1E1'), ep(2, 'S1E2')]);
  const TED_S2 = detailFor([season(1, 'TED_S1'), season(2, 'TED_S2'), season(3, 'TED_S3')], [ep(1, 'S2E1'), ep(2, 'S2E2')]);
  const SINGLE = detailFor([], [ep(1, 'ONE_E1'), ep(2, 'ONE_E2')]);
  const step = magisCore.magisSeasonStep;
  const seasonOf = magisCore.magisSeasonOfDetail;
  const contentIdFor = magisCore.magisContentIdForSeason;
  // 1. Serie multi-temporada: pedir la 2 desde el detalle de la 1 => refetch al contentId de la 2.
  check('S2 pedida desde detalle S1: refetch a TED_S2', step(TED_S1, 'TED_S1', 2), { refetch: true, contentId: 'TED_S2' });
  // 2. Pedir la temporada que ya es el detalle => sin refetch, mismo contentId.
  check('S1 pedida desde detalle S1: sin refetch', step(TED_S1, 'TED_S1', 1), { refetch: false, contentId: 'TED_S1' });
  // 3. El detalle de la S2 también se reconoce como temporada 2.
  check('detalle S2 se identifica como temporada 2', step(TED_S2, 'TED_S2', 2), { refetch: false, contentId: 'TED_S2' });
  // 4. Temporada inexistente en una serie multi-temporada => SIN resultado.
  check('temporada 99 inexistente: sin resultado', step(TED_S1, 'TED_S1', 99), null);
  // 5. Lista vacía + temporada 1 => avanzar normal (serie de una sola temporada).
  check('una sola temporada, pedir la 1: avanza', step(SINGLE, 'ONE', 1), { refetch: false, contentId: 'ONE' });
  // 6. Lista vacía + CUALQUIER otra temporada => SIN resultado (nunca otro capítulo de la 1).
  check('una sola temporada, pedir la 2: sin resultado', step(SINGLE, 'ONE', 2), null);
  // 7. Sin temporada pedida (0) => avanzar tal cual.
  check('sin temporada pedida: avanza sin refetch', step(SINGLE, 'ONE', 0), { refetch: false, contentId: 'ONE' });
  // 8. Lista no vacía sin la entrada propia => "no sé cuál es", pero con destino claro hay refetch.
  const UNKNOWN = detailFor([season(1, 'TED_S1'), season(2, 'TED_S2')], [ep(1, 'XE1')]);
  check('contentId propio ausente: refetch al destino conocido', step(UNKNOWN, 'OTRO_ID', 2), { refetch: true, contentId: 'TED_S2' });
  check('contentId propio ausente sin destino: avanzar (perder capítulos es peor)', step(UNKNOWN, 'OTRO_ID', 3), { refetch: false, contentId: 'OTRO_ID' });
  // 9. Lecturas sueltas: seasonOfDetail y contentIdForSeason.
  check('seasonOfDetail: lista vacía es temporada 1', seasonOf(SINGLE, 'ONE'), 1);
  check('seasonOfDetail: entrada propia manda', seasonOf(TED_S2, 'TED_S2'), 2);
  check('seasonOfDetail: sin entrada propia es null', seasonOf(UNKNOWN, 'OTRO_ID'), null);
  check('seasonOfDetail: sin assetData es temporada 1', seasonOf({}, 'X'), 1);
  check('contentIdForSeason: la pedida existe', contentIdFor(TED_S1, 3), 'TED_S3');
  check('contentIdForSeason: la pedida no existe', contentIdFor(SINGLE, 2), null);
}

console.log('--- selftest resolvers compartidos: uqload (cinemitas, offline) ---');
// Fixture = HTML real de https://uqload.org/embed-zosn5r0qwbj4.html (2026-12-02) recortado a la
// línea PACKED del player: el resto de la página es el chrome del sitio. El mirror uqload.org ->
// uqload.vc contesta "Video embed restricted for this domain" (38 bytes) a cualquier Referer del
// propio dominio, así que el Referer que mandaba el resolver hacía que cinemitas contara los
// embeds de uqload como "resolve sin resultado".
{
  const realFetch = globalThis.fetch;
  const UQLOAD_RESTRICTED = 'Video embed restricted for this domain';
  const UQLOAD_PACKED = "<script type='text/javascript'>eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c.toString(a)+'\\\\b','g'),k[c]);return p}('p(\"49\").b8({b7:[{23:\"1i://2r.1a.18/b6/2q/2p/b5/b4.b3?t=b2&s=4s&e=b1&v=4t&i=0.0&b0=0\"}],az:\"1i://2r.1a.18/i/2q/2p/ay.ax\",2j:\"1n%\",2i:\"1n%\",aw:\"av\",au:\"as\",ar:\"aq\",ap:\\'ao\\',j:[{23:\"1i://2r.1a.18/55/2q/2p/an.55\",53:\"am\"},{23:\"/54/4m.54\",al:\"ak 1o\",53:\"1o\"}],1o:{aj:1,ai:\\'#ah\\',ag:\\'#af\\',ae:\"ad\",ac:30,ab:\\'1n\\',},\\'aa\\':{\"a9\":\"a8 (a7 a6)\"},a5:\"a4\",a3:\"a2\",a1:\"/a0\",52:{23:\"1i://1a.18/9z/52-w.q\",9y:\"1i://1a.18\",1d:\"9x-9w\",4g:\"5\",1s:1l},9v:{},9u:1l,33:[1,1.25,1.5,2]});k 2n,2o;k 9t=0,9s=0;k f=p();k 50=0,9r=0,9q=0,15=0;$.9p({9o:{\\'9n-9m\\':\\'4d-9l\\'}});f.r(\\'9k\\',b(x){g(5>0&&x.1d>=5&&2o!=1){2o=1;$(\\'1c.9j\\').9i(\\'9h\\')}g(x.1d>=15+5||x.1d<15){15=x.1d;2m.9g(\\'2l\\',9f.9e(15),{9d:60*60*24*7})}});f.r(\\'1u\\',b(x){50=x.1d});f.r(\\'4b\\',b(x){4v(x)});f.r(\\'9c\\',b(){$(\\'1c.4u\\').9b();2m.4c(\\'2l\\')});f.r(\\'4l\\',b(x){});f.r(\\'9a\\',b(x){});99 98=16=>4y.4x.97(4z 4n(`(^|)${16}=([^;]+)`))?.at(2);b 94(16,4w,1v){k 22=4z 93();22.92(22.91()+(1v*90));4y.4x=16+\"=\"+4w+\"; 8z=\"+22.8y()+\"; 8x=.1a.18; 1m=/; 8w=8v; 8u\"}b 4v(x){$(\\'1c.4u\\').1s();$(\\'#8t\\').1s();g(2n)28;2n=1;k 20=0;g(37.8s==1){20=1}g(\\'1\\'!=\\'\\'){$.4p(\\'/8r?4k=4r&8q=4t&8p=4s-8o&20=\\'+20,b(4q){1r.1q(\\'4r:\\'+4q)})}k 15=2m.4p(\\'2l\\');g(15>0){p().1u(15)}}b 8n(){k j=f.2w(4o);1r.1q(j);g(j.1j>1){2u(i=0;i<j.1j;i++){g(j[i].16==4o){1r.1q(\\'!!=\\'+i);f.2s(i)}}}}f.r(\\'8m\\',b(){f.r(\\'8l\\',b(2k){g(4n(\\'4m\\').8k(2k.j[2k.8j].8i)){p().4l(1l);p().8h(0);4j(\\'/?4k=8g&8f=36\\')}});b 4j(4e){k $1z=$(\"<1c />\").4i({1d:\"8e\",2j:\"1n%\",2i:\"1n%\",8d:0,4f:0,4h:8c,8b:\"8a(10%, 10%, 10%, 0.4)\",\"89-88\":\"87\"});$(\"<86 />\").4i({2j:\"60%\",2i:\"60%\",4h:85,\"4g-4f\":\"84\"}).83({\\'82\\':4e,\\'81\\':\\'0\\',\\'80\\':\\'4d\\'}).4a($1z);$1z.7z(b(){$(7y).4c();p().4b()});$1z.4a($(\\'#49\\'))}p().1p(\\'<q 3q=\"3p://3o.3n.3m/3k/q\" 3j=\"a-q-1b a-q-1b-7x\" 3i=\"0 0 1x 1x\" 3h=\"1f\"><1m d=\"m 25.7w,57.7u v 7t.3 c 0.7s,2.7r 2.7q,4.7p 4.8,4.8 h 62.7 v -19.3 h -48.2 v -96.4 45 7o.7n v 19.3 c 0,5.3 3.6,7.2 8,4.3 l 41.8,-27.9 c 2.7m,-1.7k 4.7j,-5.7i 2.7,-8 -0.7h,-1.7g -1.7f,-2.7e -2.7,-2.7 l -41.8,-27.9 c -4.4,-2.9 -8,-1 -8,4.3 v 19.3 45 30.7d c -2.7c,0.7b -4.7a,2.79 -4.9,4.9 z m 78.77,73.76 c -3.42,-6.40 -10.3z,-10.3y -17.7,-10.6 -7.3x,0.3w -13.3v,4.3u -17.7,10.6 -8.1y,14.3t -8.1y,32.3s 0,46.3 3.42,6.40 10.3z,10.3y 17.7,10.6 7.3x,-0.3w 13.3v,-4.3u 17.7,-10.6 8.1y,-14.3t 8.1y,-32.3s 0,-46.3 z m -17.7,47.2 c -7.8,0 -14.4,-11 -14.4,-24.1 0,-13.1 6.6,-24.1 14.4,-24.1 7.8,0 14.4,11 14.4,24.1 0,13.1 -6.5,24.1 -14.4,24.1 z m -47.75,9.74 v -51 l -4.8,4.8 -6.8,-6.8 13,-12.72 c 3.71,-3.70 8.6z,-0.6y 8.2,3.4 v 62.6x z\"></1m></q>\\',\"6w 10 1v\",b(){p().1u(p().3b()+10)},\"3r\");$(\"1c[3a=3r]\").38().6u(\\'.a-1b-2h\\');p().1p(\\'<q 3q=\"3p://3o.3n.3m/3k/q\" 3j=\"a-q-1b a-q-1b-2h\" 3i=\"0 0 1x 1x\" 3h=\"1f\"><1m d=\"6t.2,6s.6r.y,21.y,0,0,0-17.7-10.6,21.y,21.y,0,0,0-17.7,10.6,44.1w,44.1w,0,0,0,0,46.3,21.y,21.y,0,0,0,17.7,10.6,21.y,21.y,0,0,0,17.7-10.6,44.1w,44.1w,0,0,0,0-46.6q-17.7,47.2c-7.8,0-14.4-11-14.4-24.6p.6-24.1,14.4-24.1,14.4,11,14.4,24.6o.4,3g.6n,95.5,3g.6m-43.4,9.7v-6l-4.8,4.8-6.8-6.8,13-6k.8,4.8,0,0,1,8.2,3.6j.7l-9.6-.6i-6h.6g.6f.3f,4.3f,0,0,1-4.8,4.6e.6v-19.6d.2v-96.6c.6b.6a,5.3-3.6,7.2-8,4.3l-41.8-27.69.3e,6.3e,0,0,1-2.7-8,5.3d,5.3d,0,0,1,2.7-2.68.8-27.67.4-2.9,8-1,8,4.66.65.64.3c,4.3c,0,0,1,63.1,57.61\"></1m></q>\\',\"5z 10 1v\",b(){k 1t=p().3b()-10;g(1t<0)1t=0;p().1u(1t)},\"39\");$(\"1c[3a=39]\").38().5y(\\'.a-1b-5x\\');$(\"1c.a-1b-2h\").1s()});p().1p(\"/34/5w.5v\",\"5u r 5t\",b(){k 35=37.2g(\\'1i://1a.18/36.5s\\',\\'5r\\');35.5q()},\"5p\");f.r(\"u\",b(1e){k 2b=1e.2b;k j=1e.j;1r.1q(j);g(j.1j<2)28;$(\\'.a-n-5o-5n\\').5m(b(){$(\\'#a-n-o-u\\').2d(\\'a-n-o-1k\\');$(\\'.a-o-u\\').1h(\\'1g-2e\\',\\'1f\\')});f.1p(\"/34/5l.q\",\"5k 5j\",b(){$(\\'.a-31\\').5i(\\'a-n-2g\\');$(\\'.a-n-1o, .a-n-33\\').1h(\\'1g-2f\\',\\'1f\\');g($(\\'.a-31\\').5h(\\'a-n-2g\\')){$(\\'.a-o-u\\').1h(\\'1g-2f\\',\\'1l\\');$(\\'.a-o-u\\').1h(\\'1g-2e\\',\\'1l\\');$(\\'.a-n-o-5g\\').2d(\\'a-n-o-1k\\');$(\\'.a-n-o-u\\').2z(\\'a-n-o-1k\\');$(\\'.a-n-5f :5e-5d\\').2z(\\'a-n-o-1k\\')}5c{$(\\'.a-o-u\\').1h(\\'1g-2f\\',\\'1f\\');$(\\'.a-o-u\\').1h(\\'1g-2e\\',\\'1f\\');$(\\'.a-n-o-u\\').2d(\\'a-n-o-1k\\')}},\"5b\");f.r(\"5a\",b(1e){2a.59(\\'29\\',1e.j[1e.2b].16)});g(2a.2y(\\'29\\')){58(\"2x(2a.2y(\\'29\\'));\",56)}});k 26;b 2x(2t){k j=f.2w();g(j.1j>1){2u(i=0;i<j.1j;i++){g(j[i].16==2t){g(i==26){28}26=i;f.2s(i)}}}}',36,405,'||||||||||jw|function||||player|if|||tracks|var|||settings|submenu|jwplayer|svg|on|||audioTracks||||589|||||||lastt|name||vc||uqload|icon|div|position|event|false|aria|attr|https|length|active|true|path|100|captions|addButton|log|console|hide|tt|seek|sec|769|240|60009|dd|adb||date|file|||current_audio||return|default_audio|localStorage|currentTrack||removeClass|expanded|checked|open|rewind|height|width|tr|ttzosn5r0qwbj4|ls|vvplay|vvad|01244|01|strm2|setCurrentAudioTrack|audio_name|for||getAudioTracks|audio_set|getItem|addClass||controls||playbackRates|images|win|zosn5r0qwbj4|window|detach|ff00|button|getPosition|974|887|013|867|178|focusable|viewBox|class|2000||org|w3|www|http|xmlns|ff11|06475|23525|29374|97928|30317|31579|29683|38421|30626||72072|||H||||vplayer|appendTo|play|remove|no|url|top|margin|zIndex|css|openIframeOverlay|op|pause|empty|RegExp|track_name|get|data|view|1796229000|4540309|video_ad|doPlay|value|cookie|document|new|prevt||logo|kind|srt|vtt|300||setTimeout|setItem|audioTrackChanged|dualSound|else|child|last|menu|quality|hasClass|toggleClass|Track|Audio|dualy|mousedown|buttons|topbar|download11|focus|_blank|html|site|Watch|png|download2|playback|insertBefore|Rewind||778Z||214|2A4|3H209|3v19|9c4|7l41|9a6|3c0|1v19|4H79|3h48|8H146|3a4|2v125|130|1Zm162|4v62|13a4|51l|278Zm|278|1S103|1s6|3Zm|078a21|131|M113|insertAfter||Forward|69999|88605|21053|03598|02543|99999||72863|77056|04577|422413|163|210431|860275|03972|689569|893957|124979|52502|174985|57502|04363|13843|480087||93574|99396|160|76396|164107|63589|03604|125|778||993957|rewind2|this|click|scrolling|frameborder|src|prop|50px|1000001|iframe|center|align|text|rgba|background|1000000|left|absolute|file_code|upload_srt|setCurrentCaptions|id|track|test|captionsChanged|ready|set_audio_track|3d858814da861adfb1d81788b7898230|hash|view_id|dl|adbon|over_player_msg|Secure|None|SameSite|domain|toGMTString|expires|1000|getTime|setTime|Date|createCookieSec|||match|readCookie|const|bufferChange|show|complete|ttl|round|Math|set|slow|fadeIn|video_ad_fadein|time|cache|Cache|Content|headers|ajaxSetup|v2done|tott|vastdone2|vastdone1|playbackRateControls|cast|bar|control|link|images2|premium|aboutlink|UQLOAD|abouttext|netflix2|skin|kbps|764|360p|763|qualityLabels|fontOpacity|backgroundOpacity|Tahoma|fontFamily|303030|backgroundColor|FFFFFF|color|userFontScale|Upload|label|thumbnails|atn8rbkz7v7r_sli|metadata|preload|landscape|fullscreenOrientationLock|6046||duration|uniform|stretching|jpg|atn8rbkz7v7r|image|sp|14400|eDo09_W0L2pPTYqIQ6WXt9dWb3XOZppMlDjwlZB66jk|m3u8|master|atn8rbkz7v7r_n|hls2|sources|setup'.split('|')))";
  const UQLOAD_MASTER = "https://strm2.uqload.vc/hls2/01/01244/atn8rbkz7v7r_n/master.m3u8?t=eDo09_W0L2pPTYqIQ6WXt9dWb3XOZppMlDjwlZB66jk&s=1796229000&e=14400&v=4540309&i=0.0&sp=0";
  let calls = [];
  const uqloadStub = (report) => {
    calls = [];
    globalThis.fetch = (url, init) => {
      calls.push({ url: String(url), headers: (init && init.headers) || {} });
      const referer = String(((init && init.headers) || {}).Referer || '');
      const body = /uqload\.(com|org|vc)/i.test(referer) ? UQLOAD_RESTRICTED : UQLOAD_PACKED;
      return Promise.resolve({ ok: true, status: 200, url: String(url), text: () => Promise.resolve(body) });
    };
  };
  try {
    uqloadStub();
    const resolved = await prelude.flatResolveEmbed('https://uqload.org/embed-zosn5r0qwbj4.html');
    check('uqload: no manda Referer del propio dominio (lo bloquea)', /uqload\.(com|org|vc)/i.test(String(calls[0].headers.Referer || '')), false);
    check('uqload: master m3u8 desde el player PACKED', resolved && resolved.url, UQLOAD_MASTER);
    check('uqload: servidor etiquetado', resolved && resolved.serverName, 'Uqload');
  } finally {
    globalThis.fetch = realFetch;
  }
}

console.log('--- selftest embed69: clave LINK_CHALLENGE+LINK_SALT y PoW legado (offline) ---');
// Dos layouts del mismo payload de enlaces:
//  - actual (https://embed69.org/f/<imdb>, 2026-12-02): sin PoW; la clave AES es
//    SHA-256(LINK_CHALLENGE + LINK_SALT) y el token es base64(iv de 16 bytes + AES-256-CBC).
//  - legado (gate de sololatino, /vidurl/): PoW con POW_CHALLENGE/POW_DIFFICULTY/POW_SALT.
// Los embeds de cada host se stubean: la prueba es la derivación, no el resolver del host.
{
  const realFetch = globalThis.fetch;
  const EMBED69_COCO = "<script>\n    (function(){\n    let dataLink = [{\"file_id\":53825,\"video_language\":\"LAT\",\"sortedEmbeds\":[{\"servername\":\"vidhide\",\"link\":\"wdm+qrlkv3pcbvF8YUEjO6o1F8EFI9HBiO4Xp00MiK7WjsPiwFkp5o\\/ZYxWiU+yYwPrdGpF8Ve+XJMzzqqBukQ==\",\"type\":\"video\"},{\"servername\":\"voe\",\"link\":\"vNvkDyQG\\/BZmtIQ47FcrmHYw1jtKrfmANaM+02m\\/zjqpA2rtaXWAUz0CY77XD94+\",\"type\":\"video\"},{\"servername\":\"streamwish\",\"link\":\"nIP0vQfY8hUwtLOkNUxsxayprMQBovtkLal\\/i\\/bXrsm6psmdNiCLRfuBidH8LPDT5E5U5zIfK\\/KNFRe94\\/5mQQ==\",\"type\":\"video\"}],\"downloadEmbeds\":[{\"servername\":\"streamwish\",\"link\":\"k\\/aFs1UWgsQgfmqduNe9dvLnG6P16fVOTKUsPtiLeH+\\/Rgt42CwthTigmqz17amzsmDgIX61MO9+IjsTVzs3+g==\",\"type\":\"download\"},{\"servername\":\"vidhide\",\"link\":\"x4V28rwl5AkMxVVmGf4sw053jvkarbtWLVwTc2M49R4ixMi+gR1lXbv6YntTtOJ5HaCfchv6AvlRotRG+8gSyA==\",\"type\":\"download\"}]},{\"file_id\":53792,\"video_language\":\"ESP\",\"sortedEmbeds\":[{\"servername\":\"vidhide\",\"link\":\"5aDo\\/HQ87\\/k5HtT9pzvCLWTCwaO5XhmgSInff0siM0zzftUvvLZByjumoKNXt+eXqlFG\\/vOjFuEjztLy9beOFQ==\",\"type\":\"video\"},{\"servername\":\"voe\",\"link\":\"H0voFjQzhpm5IjNFajc6G2sk87tz\\/GMGCfKnU7IY39JlLsGeS38OT63FgL57bRaS\",\"type\":\"video\"},{\"servername\":\"streamwish\",\"link\":\"xzVKiXTWqiZT2AF6lrwZxPlH\\/z2VfQ5yzr\\/8emWWhmN5tW5rn3c85i9b5+DWHlAeexT1M7MtLfnxaBqb1qAyQA==\",\"type\":\"video\"}],\"downloadEmbeds\":[{\"servername\":\"streamwish\",\"link\":\"1QwBYFTkFJHr1Szvyx2BbsbQXmhEoQPFhxHjuEgIwD4yn6chNfJWms59UprDEiXfUJWhNHhS2nZCvymQevZ1BQ==\",\"type\":\"download\"},{\"servername\":\"vidhide\",\"link\":\"rWCWwcNzyCyZvnEtnhGM9+ZBXG7PoIfaa0R8cQUcNaU36ila19BZsZOZwh1so2WYmVC26D9gqRihZi1f+5BQNA==\",\"type\":\"download\"}]},{\"file_id\":53826,\"video_language\":\"SUB\",\"sortedEmbeds\":[{\"servername\":\"vidhide\",\"link\":\"x8ihknZw7Xfb9dWbugJoYskqJpyvgFrTTBEDxKFpBb6y49c1x34t+UbTYPTLy\\/s5yATmrUBrO2wW5CZtte8O7A==\",\"type\":\"video\"},{\"servername\":\"voe\",\"link\":\"7K\\/Ic8+2deePOunDfWDjm3u0vTvT42CtSkxVr6mTziRbP6Vt1EtU7fFM\\/LB9uD5s\",\"type\":\"video\"},{\"servername\":\"streamwish\",\"link\":\"3TG2UVcEVlPpdrVmu92FW\\/\\/aGfkLt2I8ZS+DG89\\/Zjb7\\/LQyHojy62LmtJhNQZ9smho749USoGjtWofeSTvCsA==\",\"type\":\"video\"}],\"downloadEmbeds\":[{\"servername\":\"streamwish\",\"link\":\"LhEqc2gv7ICMGzxc3dsk9UrizqP2aXeFiO\\/ivqBmdLaydqsg+6C3SUQ2APSAk47ZF4UFmGWDMFxMPm8QQyx7Og==\",\"type\":\"download\"},{\"servername\":\"vidhide\",\"link\":\"D2S3J185WnAyWW2Q9wi+xPDLyp\\/rltoY9b2GUqmW1uZzD56IEZrzguiUhPYAzMo6CC2YjwwNloEVNRruKMDbJg==\",\"type\":\"download\"}]}];\n    let linkKeyBytes = null;\n\n    const LINK_CHALLENGE = 'eed37f814c4ea02b369b5e219d2fd7ee';\n    const LINK_SALT = '6d07665b9850a0db';\n\n    async function getLinkKey() {\n        if (linkKeyBytes) return linkKeyBytes;\n        const raw = new TextEncoder().encode(LINK_CHALLENGE + LINK_SALT);\n        linkKeyBytes = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));\n        return linkKeyBytes;\n    }\n</script>";
  const POW_PAGE = "<!-- fixture: layout legado con PoW (sololatino gate / vidurl) -->\n<html><body><script>\nvar POW_CHALLENGE = 'c0ffee1234567890abcdef';\nvar POW_DIFFICULTY = 2;\nvar POW_SALT = '0ddba11cafe';\nlet dataLink = [{\"file_id\":1,\"video_language\":\"LAT\",\"sortedEmbeds\":[{\"servername\":\"voe\",\"link\":\"MDEyMzQ1Njc4OWFiY2RlZr/fy6Wa4M7zx1Y7EmIf8R1gcj7oyO7y1Xnh+ZxH3p9qbSE1hIKISpbmfUr0Fa0z9A==\",\"type\":\"video\"}],\"downloadEmbeds\":[]}];\nlet linkKeyBytes = null;\n</script></body></html>";
  const POW_TOO_HARD = "<!-- fixture: layout legado con PoW (sololatino gate / vidurl) -->\n<html><body><script>\nvar POW_CHALLENGE = 'c0ffee1234567890abcdef';\nvar POW_DIFFICULTY = 5;\nvar POW_SALT = '0ddba11cafe';\nlet dataLink = [{\"file_id\":1,\"video_language\":\"LAT\",\"sortedEmbeds\":[{\"servername\":\"voe\",\"link\":\"MDEyMzQ1Njc4OWFiY2RlZr/fy6Wa4M7zx1Y7EmIf8R1gcj7oyO7y1Xnh+ZxH3p9qbSE1hIKISpbmfUr0Fa0z9A==\",\"type\":\"video\"}],\"downloadEmbeds\":[]}];\nlet linkKeyBytes = null;\n</script></body></html>";
  const POW_LINK = "https://voe.sx/e/legacy-pow-fixture";
  let calls = [];
  const embed69Stub = (pageFor) => {
    calls = [];
    globalThis.fetch = (url, init) => {
      calls.push({ url: String(url), headers: (init && init.headers) || {} });
      return Promise.resolve({ ok: true, status: 200, url: String(url), text: () => Promise.resolve(pageFor(String(url))) });
    };
  };
  try {
    embed69Stub((url) => {
      if (url.indexOf('embed69.org/f/') !== -1) return EMBED69_COCO;
      if (url.indexOf('voe.sx') !== -1) return '<html>{"mp4":"https://voe.sx/dl/fixture/master.mp4"}</html>';
      if (url.indexOf('vibuxer.com') !== -1) return '<html>file:"https://vibuxer.com/stream/fixture/master.m3u8"</html>';
      return '<html>file:"https://morencius.com/v/fixture/master.m3u8"</html>';
    });
    const streams = await prelude.flatResolveEmbed69Page('https://embed69.org/f/tt2380307', 'Embed69');
    // El payload trae LAT + ESP + SUB; el filtro de idioma del dueño corre después, en el provider.
    check('embed69: descifra los 9 embeds del payload (LAT/ESP/SUB)', streams.length, 9);
    check('embed69: títulos de los embeds descifrados', streams.map(s => s.title), [
      'Latino - vidhide HD', 'Latino - voe HD', 'Latino - streamwish HD',
      'Castellano - vidhide HD', 'Castellano - voe HD', 'Castellano - streamwish HD',
      'Subtitulado - vidhide HD', 'Subtitulado - voe HD', 'Subtitulado - streamwish HD',
    ]);
    check('embed69: URLs descifradas', [...new Set(streams.map(s => s.url))], [
      'https://morencius.com/v/fixture/master.m3u8',
      'https://voe.sx/dl/fixture/master.mp4',
      'https://vibuxer.com/stream/fixture/master.m3u8',
    ]);
    // PRESERVE: el layout legado con PoW sigue derivando la misma clave.
    embed69Stub((url) => (url.indexOf('example.test/f/') !== -1 ? POW_PAGE : '<html>{"mp4":"https://voe.sx/dl/pow.mp4"}</html>'));
    const legacy = await prelude.flatResolveEmbed69Page('https://example.test/f/tt0000001', 'Embed69');
    check('embed69 PoW legado: token AES descifrado', [legacy.length, calls.some(c => c.url === POW_LINK)], [1, true]);
    // PRESERVE: un PoW por encima del tope se salta (no se gira SHA-256 síncrono en TV).
    embed69Stub((url) => (url.indexOf('example.test/f/') !== -1 ? POW_TOO_HARD : '<html>{"mp4":"https://voe.sx/dl/pow.mp4"}</html>'));
    check('embed69: POW_DIFFICULTY sobre el tope se salta', await prelude.flatResolveEmbed69Page('https://example.test/f/tt0000002', 'Embed69'), []);
  } finally {
    globalThis.fetch = realFetch;
  }
}

console.log('--- selftest embed69: LINK_CHALLENGE sin LINK_SALT no secuestra el PoW legado (offline) ---');
// Guarda del orden de evaluación de flatDeriveKey: la rama LINK_* exige AMBAS claves; con la
// mitad del layout nuevo el HTML legado debe seguir derivando su clave por PoW.
{
  const realFetch = globalThis.fetch;
  const nodeCrypto = require('node:crypto');
  const IV = Buffer.from('0123456789abcdef');
  const tokenFor = (key, url) => {
    const c = nodeCrypto.createCipheriv('aes-256-cbc', key, IV);
    return Buffer.concat([IV, c.update(url), c.final()]).toString('base64');
  };
  const POW_C = 'c0ffee1234567890abcdef', POW_S = '0ddba11cafe';
  let nonce = 0;
  while (nodeCrypto.createHash('sha256').update(POW_C + String(nonce)).digest('hex')[0] !== '0') nonce++;
  const powKey = nodeCrypto.createHash('sha256').update(POW_C + String(nonce) + POW_S).digest();
  const HALF_LINK = `<html><script>\nvar POW_CHALLENGE = '${POW_C}';\nvar POW_DIFFICULTY = 1;\nvar POW_SALT = '${POW_S}';\nconst LINK_CHALLENGE = 'solo-challenge-sin-salt';\nlet dataLink = [{"file_id":1,"video_language":"LAT","sortedEmbeds":[{"servername":"voe","link":"${tokenFor(powKey, 'https://voe.sx/e/fallback')}","type":"video"}],"downloadEmbeds":[]}];\n</script></html>`;
  try {
    globalThis.fetch = (u) => {
      const s = String(u);
      const body = s.indexOf('example.test/f/') !== -1 ? HALF_LINK : '<html>{"mp4":"https://voe.sx/dl/probe/master.mp4"}</html>';
      return Promise.resolve({ ok: true, status: 200, url: s, text: () => Promise.resolve(body) });
    };
    const out = await prelude.flatResolveEmbed69Page('https://example.test/f/tt0000003', 'Embed69');
    check('embed69: LINK_CHALLENGE sin LINK_SALT cae al PoW legado', out.map(s => s.url), ['https://voe.sx/dl/probe/master.mp4']);
  } finally {
    globalThis.fetch = realFetch;
  }
}

console.log('--- selftest pow.js (gemelo no-flat): LINK_* y PoW legado (offline) ---');
// lib/pow.js lo usan los providers no-flat (sololatino, vidurl): mismo contrato de clave que el
// prelude, verificado contra node:crypto y no sólo contra sí mismo.
{
  const nodeCrypto = require('node:crypto');
  const pow = require('./lib/pow.js');
  const hex = (b) => Buffer.from(b).toString('hex');
  const LINK_PAGE = "<script>const LINK_CHALLENGE = 'lc-x';\nconst LINK_SALT = 'ls-y';</script>";
  check('pow.deriveAesKey LINK_* = SHA256(LINK_CHALLENGE+LINK_SALT)',
    hex(pow.deriveAesKey(LINK_PAGE)),
    nodeCrypto.createHash('sha256').update('lc-xls-y').digest('hex'));
  const POW_C = 'powc-probe', POW_S = 'pows-probe';
  let nonce = 0;
  while (nodeCrypto.createHash('sha256').update(POW_C + String(nonce)).digest('hex')[0] !== '0') nonce++;
  check('pow.deriveAesKey PoW legado = SHA256(challenge+nonce+salt)',
    hex(pow.deriveAesKey(`var POW_CHALLENGE = '${POW_C}';\nvar POW_DIFFICULTY = 1;\nvar POW_SALT = '${POW_S}';`)),
    nodeCrypto.createHash('sha256').update(POW_C + String(nonce) + POW_S).digest('hex'));
  check('pow.deriveAesKey sin layout reconocible', pow.deriveAesKey('<html>sin claves</html>'), null);
}

/* ------------------------------------------------------------------ helpers de composición */

/** Compone en memoria el MISMO artefacto que arma build.cjs (lib/flat-prelude.js + flat/<id>.js)
 * para probar el código que corre en el dispositivo sin red y sin escribir dist/.
 * `probe` expone funciones internas del prelude (el prelude no las exporta todas a module). */
function compileFlat(id, probeNames) {
  const preludeSource = readFileSync(new URL('./lib/flat-prelude.js', import.meta.url), 'utf8');
  const bodySource = id === null ? '' : readFileSync(new URL(`./flat/${id}.js`, import.meta.url), 'utf8');
  const target = { exports: {} };
  const probe = probeNames.map(name => name + ': (typeof ' + name + ' === \'undefined\' ? null : ' + name + ')').join(', ');
  const factory = new Function('module', 'fetch', 'console',
    preludeSource + '\n' + bodySource + '\n;module.exports.probe = { ' + probe + ' };');
  factory(target, (...args) => globalThis.fetch(...args), { log() {} });
  return target.exports;
}

/** Listado real de embeds de cinemitas para Coco (2026-12-02): 6 entradas DooPlay,
 * 3 de waaw.to (gateadas con captcha server-side) y 3 de uqload. */
const CINEMITAS_OPTIONS = [
  { nume: '1', label: 'LATINO HD', embed: 'https://uqload.org/embed-vi8upckgckf7.html' },
  { nume: '2', label: 'LATINO HD', embed: 'https://waaw.to/f/mdpJDoLlPpgQ' },
  { nume: '3', label: 'CASTELLANO', embed: 'https://uqload.org/embed-zosn5r0qwbj4.html' },
  { nume: '4', label: 'CASTELLANO', embed: 'https://waaw.to/f/ThciHASXMZhY' },
  { nume: '5', label: 'SUBITULADO', embed: 'https://uqload.org/embed-2dup1ribhwyp.html' },
  { nume: '6', label: 'SUBITULADO', embed: 'https://waaw.to/f/tvrJ98TN8j2b' },
];
const CINEMITAS_PAGE = '<html><ul>' + CINEMITAS_OPTIONS.map(o =>
  '<li class="dooplay_player_option" data-post=\'7\' data-nume=\'' + o.nume + '\' data-type=\'movie\'><span>' + o.label + '</span></li>').join('') + '</ul></html>';

/** Master m3u8 del fixture de uqload: el código de ficha sale de la propia URL pedida. */
function cinemitasUqloadMaster(embed) {
  return 'https://strm2.uqload.vc/hls2/01/01244/' + (String(embed).match(/embed-(\w+)\.html/) || [])[1] + '_,n/master.m3u8?t=fixture';
}

/** Stub de red de cinemitas (TMDB -> ficha DooPlay -> admin-ajax -> embed). Devuelve las URLs
 * pedidas para poder afirmar qué host se tocó y cuál no. Sin red. */
function installCinemitasStub() {
  const calls = [];
  const respond = (url, body, asJson) => Promise.resolve({
    ok: true, status: 200, url,
    text: () => Promise.resolve(asJson ? JSON.stringify(body) : body),
    json: () => Promise.resolve(body),
  });
  globalThis.fetch = (url, init) => {
    const target = String(url);
    calls.push(target);
    if (target.indexOf('api.themoviedb.org') !== -1) {
      return respond(target, { title: 'Coco', original_title: 'Coco', release_date: '2017-11-22' }, true);
    }
    if (target.indexOf('/wp-admin/admin-ajax.php') !== -1) {
      const nume = (String((init && init.body) || '').match(/nume=([^&]+)/) || [])[1];
      const option = CINEMITAS_OPTIONS.filter(o => o.nume === nume)[0];
      return respond(target, { embed_url: option ? option.embed : '' }, true);
    }
    if (target.indexOf('cinemitas.org/') !== -1) return respond(target, CINEMITAS_PAGE, false);
    if (/waaw\.to/.test(target)) return respond(target, '<html>file:"https://waaw.to/v/fixture/master.m3u8"</html>', false);
    if (/uqload\./.test(target)) return respond(target, '<html><script>sources = ["' + cinemitasUqloadMaster(target) + '"]</script></html>', false);
    return respond(target, '', false);
  };
  return calls;
}

console.log('--- selftest morencius = Online (S7, offline) ---');
// Decisión del dueño (2026-12-02, L6): los embeds servidos por morencius.com (clon de VidHide
// bajo dominio propio, 2 de 3 por caso en embed69) cuentan como 'Online' y pasan la whitelist
// con HD/720p/1080p. Sin abrir streamwish ni vidhide enteros: morencius NO entra en
// FLAT_FAMILIES (si entrara en 'vidhide' la etiqueta pasaría a 'VidHide'), y el descifrador de
// vidhide no se toca: sólo se le da el layout real del clon.
{
  const realFetch = globalThis.fetch;
  const flat = compileFlat(null, ['flatFamily', 'flatServerLabel', 'flatOwnerServerOk', 'flatResolveEmbed', 'flatResolveEmbed69Page']);
  const MORENCIUS = 'https://morencius.com/embed/ayss5tmup2xs';
  check('morencius: no se abre la familia vidhide/streamwish', flat.probe.flatFamily(MORENCIUS), null);
  check('morencius: etiqueta Online', flat.probe.flatServerLabel(MORENCIUS), 'Online');
  check('morencius: pasa la whitelist con HD/720p/1080p', ['HD', '720p', '1080p'].map(q => flat.probe.flatOwnerServerOk(MORENCIUS, q)), [true, true, true]);
  check('morencius: 480p sigue fuera de la whitelist', flat.probe.flatOwnerServerOk(MORENCIUS, '480p'), false);
  // Página real del clon (2026-12-02): player VidHide con `hls4` y SIN `file:`; el resolver
  // genérico no la entiende y el embed se perdía como "resolve sin resultado (generico)".
  const VIDHIDE_MASTER = 'https://cdn7.acek-cdn.com/hls2/01/05920/ayss5tmup2xs_,l,n,.urlset/master.m3u8?t=abc&s=1';
  const VIDHIDE_PAGE = '<html><script>jwplayer("v").setup({"hls4":"' + VIDHIDE_MASTER + '"})</script></html>';
  // El CDN al que apunta el clon cae en la familia vidhide (acek-cdn): NO se abre esa familia
  // entera, sólo cuenta cuando el embed vino de morencius (declaración `server` del provider).
  const ACEK = VIDHIDE_MASTER;
  check('morencius: un CDN vidhide suelto sigue fuera de la whitelist', flat.probe.flatOwnerServerOk(ACEK, '720p'), false);
  check('morencius: declarado Online pasa la whitelist del CDN', flat.probe.flatOwnerServerOk(ACEK, '720p', 'Online'), true);
  check('morencius: declarado Online con 480p no pasa', flat.probe.flatOwnerServerOk(ACEK, '480p', 'Online'), false);
  // Página del payload de enlaces con la clave actual (LINK_CHALLENGE + LINK_SALT) y un único
  // embed LATINO servido por morencius: el collector tiene que declararlo 'Online'.
  const nodeCrypto = require('node:crypto');
  const LINK_C = 'sf7-morencius-challenge', LINK_S = 'sf7-morencius-salt';
  const IV = Buffer.from('0123456789abcdef');
  const linkKey = nodeCrypto.createHash('sha256').update(LINK_C + LINK_S).digest();
  const tokenFor = (url) => {
    const cipher = nodeCrypto.createCipheriv('aes-256-cbc', linkKey, IV);
    return Buffer.concat([IV, cipher.update(url), cipher.final()]).toString('base64');
  };
  const PAYLOAD_PAGE = '<script>const LINK_CHALLENGE = \'' + LINK_C + '\';const LINK_SALT = \'' + LINK_S + '\';'
    + 'let dataLink = [{"file_id":1,"video_language":"LAT","sortedEmbeds":[{"servername":"vidhide","link":"'
    + tokenFor(MORENCIUS) + '","type":"video"}],"downloadEmbeds":[]}];</script>';
  let calls = [];
  try {
    globalThis.fetch = (url) => {
      const target = String(url);
      calls.push(target);
      const body = target.indexOf('embed69.org/f/') !== -1 ? PAYLOAD_PAGE : VIDHIDE_PAGE;
      return Promise.resolve({ ok: true, status: 200, url: target, text: () => Promise.resolve(body) });
    };
    const collected = await flat.probe.flatResolveEmbed69Page('https://embed69.org/f/tt2380307', 'Embed69');
    check('morencius: el collector declara el stream Online', collected.map(s => s.server), ['Online']);
    check('morencius: el título del collector no cambia (payload)', collected.map(s => s.title), ['Latino - vidhide 720p']);
    const ranked = prelude.flatRankStreams(collected, ownerOpts);
    check('morencius: el embed sobrevive al filtro del dueño', ranked.map(s => s.title), ['Latino - Online 720p']);
    check('morencius: el stream publicado no filtra la marca interna', ranked.map(s => s.server), [undefined]);
    check('morencius: url y calidad del stream del dueño', ranked.length === 0 ? null : [ranked[0].url, ranked[0].quality], [ACEK + '&referer=embed69.org', '720p']);

    // PRESERVE: el layout VidHide es SÓLO para morencius; otro host no se abre por esta vía.
    globalThis.fetch = () => Promise.resolve({ ok: true, status: 200, url: 'https://otro-host.example/embed/x', text: () => Promise.resolve(VIDHIDE_PAGE) });
    check('morencius: otro host con layout VidHide no se abre', await flat.probe.flatResolveEmbed('https://otro-host.example/embed/x'), null);
  } finally {
    globalThis.fetch = realFetch;
  }
}

console.log('--- selftest cinemitas: waaw.to fuera del listado (S8, offline) ---');
// Decisión del dueño (2026-12-02, L6): waaw.to está gateado con captcha server-side, nunca
// resuelve y gasta un request por título. El listado de cinemitas puede traerlos (3 de 6 en
// Coco) pero ninguna URL de waaw debe llegar al resolver: cinemitas sirve por uqload.
{
  const realFetch = globalThis.fetch;
  const cinemitas = compileFlat('cinemitas', ['flatEmbedBlocked']);
  const calls = installCinemitasStub();
  try {
    const streams = await cinemitas.getStreams('tmdb:100', 'movie');
    check('cinemitas: no se pide ninguna URL de waaw.to', calls.filter(u => /waaw\.to/.test(u)), []);
    check('cinemitas: sirve sólo el embed de uqload (latino)', streams.map(s => s.url), [cinemitasUqloadMaster(CINEMITAS_OPTIONS[0].embed)]);
    check('cinemitas: una URL de waaw queda fuera del listado', typeof cinemitas.probe.flatEmbedBlocked === 'function' ? cinemitas.probe.flatEmbedBlocked('https://waaw.to/f/mdpJDoLlPpgQ') : 'sin helper', true);
    check('cinemitas: una URL de uqload sigue en el listado', typeof cinemitas.probe.flatEmbedBlocked === 'function' ? cinemitas.probe.flatEmbedBlocked(CINEMITAS_OPTIONS[0].embed) : 'sin helper', false);
  } finally {
    globalThis.fetch = realFetch;
  }
}

console.log('--- selftest cinemitas legacy (providers/): waaw no llega al resolver (S8, offline) ---');
// Mismo listado real por la ruta no-flat (providers/cinemitas.js -> lib/resolvers.js): el filtro
// se aplica al listado de embeds ANTES de resolveEmbed, no después de un intento fallido.
{
  const realFetch = globalThis.fetch;
  const legacy = require('./providers/cinemitas.js');
  const resolvers = require('./lib/resolvers.js');
  const calls = installCinemitasStub();
  try {
    const streams = await legacy.getStreams('tmdb:100', 'movie');
    check('cinemitas legacy: no se pide ninguna URL de waaw.to', calls.filter(u => /waaw\.to/.test(u)), []);
    check('cinemitas legacy: sirve los 3 embeds de uqload', streams.map(s => s.url).sort(), [
      cinemitasUqloadMaster('https://uqload.org/embed-2dup1ribhwyp.html'),
      cinemitasUqloadMaster('https://uqload.org/embed-vi8upckgckf7.html'),
      cinemitasUqloadMaster('https://uqload.org/embed-zosn5r0qwbj4.html'),
    ]);
    check('cinemitas legacy: waaw.to está en la lista de bloqueo', typeof resolvers.isBlockedEmbedHost === 'function' ? resolvers.isBlockedEmbedHost('https://waaw.to/f/mdpJDoLlPpgQ') : 'no export', true);
  } finally {
    globalThis.fetch = realFetch;
  }
}

console.log('--- selftest whitelist del dueño: la etiqueta del título no decide (S5/S7, offline) ---');
// Regresión latente cazada en verificación: seriesmetro publica `Latino - <server del sitio> 720p`,
// así que si la whitelist mira el label DERIVADO DEL TÍTULO, un stream sano cuya URL no sea de la
// familia uqload/vimeos se cae. La whitelist mira la URL + la declaración explícita del provider.
{
  const flat = compileFlat(null, ['flatRankStreams', 'flatOwnerRankOptions']);
  const opts = flat.probe.flatOwnerRankOptions();
  const row = (label, url) => ({ title: 'Latino - ' + label + ' 720p', url, quality: '720p' });
  for (const url of ['https://s28.fastream.to/hls/x.m3u8', 'https://cdn.ejemplo.org/v.m3u8']) {
    check('título con servidor del sitio no pierde el stream (' + url + ')',
      flat.probe.flatRankStreams([row('Fastream', url)], opts).map(s => s.quality), ['720p']);
    check('título con servidor del sitio: título publicado estable (' + url + ')',
      flat.probe.flatRankStreams([row('Fastream', url)], opts).map(s => s.title), ['Latino - Fastream 720p']);
  }
  // La declaración explícita `server` del provider sigue mandando (S7 morencius) y no se publica.
  const decl = [{ title: 'Latino - vidhide 720p', url: 'https://cdn7.acek-cdn.com/hls2/01/x_.urlset/master.m3u8', quality: '720p', server: 'Online' }];
  check('declaración provider sigue pasando y no se publica',
    flat.probe.flatRankStreams(decl, opts).map(s => [s.title, s.server]), [['Latino - Online 720p', undefined]]);
  check('un host sin declaración no pasa por familia vidhide',
    flat.probe.flatRankStreams([{ title: 'Latino - VidHide 720p', url: 'https://cdn7.acek-cdn.com/hls2/01/x_.urlset/master.m3u8', quality: '720p' }], opts), []);
}

if (selftestFailures > 0) process.exit(1);

console.log('--- casos en vivo (dist) ---');

// Resolve each scraper id to its cache-busted dist filename via the manifest.
let scrapers = [];
try {
  const manifest = JSON.parse(readFileSync(new URL('./manifest.json', import.meta.url), 'utf8'));
  scrapers = Array.isArray(manifest) ? manifest : manifest.scrapers;
} catch (error) {
  console.log(`manifest no legible: ${error.message}`);
}
const distFile = Object.fromEntries(scrapers.map(s => [s.id, `./dist/${s.filename.split('/').pop()}`]));

const CASES = [
  ['magis', 'tt2380307', 'movie', undefined, undefined, 'Coco'],
  ['magis', 'tt0903747', 'tv', 1, 1, 'Breaking Bad S1E1'],
  // Bug del dueño: S2E1 reproducía S1E1 — las dos peticiones deben dar mediaIds DISTINTOS.
  ['magis', 'tt10986410', 'tv', 1, 1, 'Ted Lasso S1E1'],
  ['magis', 'tt10986410', 'tv', 2, 1, 'Ted Lasso S2E1'],
  // Serie de UNA sola temporada: S1E1 resuelve y S2E1 debe dar NADA, no otro capítulo de la 1.
  ['magis', 'tt7366338', 'tv', 1, 1, 'Chernobyl S1E1'],
  ['magis', 'tt7366338', 'tv', 2, 1, 'Chernobyl S2E1 (no existe)'],
  ['hackstore-plain', 'tt2380307', 'movie', undefined, undefined, 'Coco'],
  ['hackstore-plain', 'tt0903747', 'tv', 1, 1, 'Breaking Bad S1E1'],
  ['embed69', 'tt2380307', 'movie', undefined, undefined, 'Coco'],
  ['embed69', 'tt0903747', 'tv', 1, 1, 'Breaking Bad S1E1'],
  ['cinemitas', 'tt2380307', 'movie', undefined, undefined, 'Coco'],
  ['seriesmetro', 'tt2380307', 'movie', undefined, undefined, 'Coco'],
  ['seriesmetro', 'tt0903747', 'tv', 1, 1, 'Breaking Bad S1E1'],
];

for (const [name, tmdbId, type, season, episode, label] of CASES) {
  if (!distFile[name] || !existsSync(new URL(distFile[name], import.meta.url))) {
    console.log(`${name.padEnd(12)} SKIP (disabled o sin dist)`);
    continue;
  }
  const provider = require(distFile[name]);
  const startedAt = Date.now();
  try {
    const streams = await Promise.race([
      provider.getStreams(tmdbId, type, season, episode),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout 75s')), 75_000)),
    ]);
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    const hosts = [...new Set(streams.map(s => { try { return new URL(s.url).host; } catch { return '(url inválida)'; } }))];
    // El mediaId del CDN (/vod/<id>_media) es el contentId de ESTE episodio: si dos peticiones
    // de la misma serie con distinta temporada producen el mismo mediaId, la temporada se ignoró.
    const mediaIds = [...new Set(streams.map(s => { const m = String(s.url || '').match(/\/vod\/([^_]+)_media/); return m ? m[1] : '-'; }))];
    console.log(`${name.padEnd(10)} ${label.padEnd(22)} ${String(streams.length).padStart(2)} streams en ${seconds}s | mediaIds: ${mediaIds.join(', ') || '-'} | hosts: ${hosts.slice(0, 3).join(', ') || '-'}`);
  } catch (error) {
    console.log(`${name.padEnd(10)} ${label.padEnd(18)} ERROR: ${error.message}`);
  }
}
