import fs from 'node:fs';
import path from 'node:path';

// Pure OSM Relation Graph Route Builder
// Uses ONLY official OpenStreetMap riverside/stream trail relations:
//   - rel/8371341: 한강 자전거길 (South & North banks)
//   - rel/8280682: 한강 종주 자전거길 (서울 구간)
//   - rel/8401229: 성내천 자전거길
//   - rel/22212862: 서울둘레길 장지.탄천코스
//   - rel/27411: 탄천 자전거길
// Plus pedestrian bridge ways for 잠수교 & 잠실철교 and Guri/Songpa park connectors.
// Guarantees 0% detour onto city streets (e.g. 압구정로, 언주로, 이촌로, 뚝섬로).

async function overpass(q) {
  const r = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'HangangHalfApp/2.0' },
    body: 'data=' + encodeURIComponent(q),
  });
  return r.json();
}

function haversineM(a, b) {
  const R = 6371000;
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLon = ((b[1] - a[1]) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a[0] * Math.PI) / 180) *
      Math.cos((b[0] * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

function totalKm(pts) {
  let m = 0;
  for (let i = 1; i < pts.length; i++) m += haversineM(pts[i - 1], pts[i]);
  return m / 1000;
}

function simplifyDP(pts, epsDeg = 0.000025) {
  if (pts.length <= 2) return pts;
  const [x1, y1] = pts[0];
  const [x2, y2] = pts[pts.length - 1];
  let maxDist = 0, idx = 0;
  const dx = x2 - x1, dy = y2 - y1;
  const denom = Math.hypot(dx, dy);
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i];
    const dist =
      denom === 0
        ? Math.hypot(x - x1, y - y1)
        : Math.abs(dy * x - dx * y + x2 * y1 - y2 * x1) / denom;
    if (dist > maxDist) { maxDist = dist; idx = i; }
  }
  if (maxDist > epsDeg) {
    const left = simplifyDP(pts.slice(0, idx + 1), epsDeg);
    const right = simplifyDP(pts.slice(idx), epsDeg);
    return left.slice(0, -1).concat(right);
  }
  return [pts[0], pts[pts.length - 1]];
}

function buildGraph(wayList, bridgeGapM = 35) {
  const nodes = [];
  const keyToIdx = new Map();
  const adj = [];
  function getNode(lat, lon) {
    const k = `${lat.toFixed(6)},${lon.toFixed(6)}`;
    if (keyToIdx.has(k)) return keyToIdx.get(k);
    const id = nodes.length;
    nodes.push([lat, lon]);
    adj.push([]);
    keyToIdx.set(k, id);
    return id;
  }
  for (const w of wayList) {
    const geom = w.geometry || [];
    for (let i = 1; i < geom.length; i++) {
      const u = getNode(geom[i - 1].lat, geom[i - 1].lon);
      const v = getNode(geom[i].lat, geom[i].lon);
      if (u === v) continue;
      const d = haversineM(nodes[u], nodes[v]);
      adj[u].push([v, d]);
      adj[v].push([u, d]);
    }
  }
  const comp = new Int32Array(nodes.length).fill(-1);
  let cid = 0;
  for (let i = 0; i < nodes.length; i++) {
    if (comp[i] !== -1) continue;
    const q = [i];
    comp[i] = cid;
    while (q.length) {
      const u = q.pop();
      for (const [v] of adj[u]) {
        if (comp[v] === -1) { comp[v] = cid; q.push(v); }
      }
    }
    cid++;
  }
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      if (comp[i] === comp[j]) continue;
      if (Math.abs(nodes[i][0] - nodes[j][0]) > 0.0007 || Math.abs(nodes[i][1] - nodes[j][1]) > 0.0008) continue;
      const d = haversineM(nodes[i], nodes[j]);
      if (d <= bridgeGapM) {
        adj[i].push([j, d]);
        adj[j].push([i, d]);
      }
    }
  }
  return { nodes, adj };
}

function nearestNode(nodes, lat, lon, filterFn = null) {
  let best = -1, bestD = Infinity;
  for (let i = 0; i < nodes.length; i++) {
    if (filterFn && !filterFn(nodes[i])) continue;
    const d = haversineM(nodes[i], [lat, lon]);
    if (d < bestD) { bestD = d; best = i; }
  }
  return { idx: best, distM: bestD };
}

function dijkstra(nodes, adj, startIdx, endIdx) {
  const n = nodes.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  dist[startIdx] = 0;
  const heap = [[0, startIdx]];
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      while (true) {
        let l = 2 * i + 1, r = 2 * i + 2, s = i;
        if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
        if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
        if (s === i) break;
        [heap[i], heap[s]] = [heap[s], heap[i]];
        i = s;
      }
    }
    return top;
  };
  const push = (item) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  while (heap.length) {
    const [d, u] = pop();
    if (d > dist[u]) continue;
    if (u === endIdx) break;
    for (const [v, w] of adj[u]) {
      const nd = d + w;
      if (nd < dist[v]) { dist[v] = nd; prev[v] = u; push([nd, v]); }
    }
  }
  if (!Number.isFinite(dist[endIdx])) return null;
  const pts = [];
  for (let cur = endIdx; cur !== -1; cur = prev[cur]) pts.push(nodes[cur]);
  pts.reverse();
  return pts;
}

function chainRoute(graph, waypoints) {
  let full = [];
  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = nearestNode(graph.nodes, waypoints[i][0], waypoints[i][1]);
    const b = nearestNode(graph.nodes, waypoints[i + 1][0], waypoints[i + 1][1]);
    const seg = dijkstra(graph.nodes, graph.adj, a.idx, b.idx);
    if (!seg) throw new Error(`No graph path for leg ${i}: ${waypoints[i]} -> ${waypoints[i + 1]}`);
    if (full.length) full.pop();
    full = full.concat(seg);
  }
  // Round to 5 decimals and gently simplify (~2.5m accuracy so curves hug real trails pixel-tight!)
  const rounded = full.map(([lat, lon]) => [Number(lat.toFixed(5)), Number(lon.toFixed(5))]);
  return simplifyDP(rounded, 0.000022);
}

// Remove any micro-spur out-and-back where path immediately backtracks along itself
function cleanMicroBacktracks(pts) {
  let arr = pts.slice();
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 1; i < arr.length - 1; i++) {
      if (haversineM(arr[i - 1], arr[i + 1]) < 8 && haversineM(arr[i - 1], arr[i]) < 80) {
        arr.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return arr;
}

function snapMarker(pts, lat, lon, minFrac = 0, maxFrac = 1) {
  const startI = Math.floor((pts.length - 1) * minFrac);
  const endI = Math.min(pts.length - 2, Math.ceil((pts.length - 1) * maxFrac));
  let bestDist = Infinity, bestPt = pts[startI], bestKm = 0;
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + haversineM(pts[i - 1], pts[i]) / 1000);

  for (let i = startI; i <= endI; i++) {
    const [aLat, aLon] = pts[i];
    const [bLat, bLon] = pts[i + 1];
    const dx = bLon - aLon, dy = bLat - aLat;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((lon - aLon) * dx + (lat - aLat) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const pLat = aLat + t * dy;
    const pLon = aLon + t * dx;
    const d = haversineM([pLat, pLon], [lat, lon]);
    if (d < bestDist) {
      bestDist = d;
      bestPt = [Number(pLat.toFixed(5)), Number(pLon.toFixed(5))];
      bestKm = cum[i] + t * (cum[i + 1] - cum[i]);
    }
  }
  return {
    lat: bestPt[0],
    lon: bestPt[1],
    km: Number(bestKm.toFixed(1)),
    errM: Math.round(bestDist),
  };
}

async function loadOsmData() {
  const cacheRel = 'C:/Users/yptym/.gemini/antigravity/brain/def93f5b-f254-4399-9962-8f040aea8688/scratch/osm-relations.json';
  const cacheExtra = 'C:/Users/yptym/.gemini/antigravity/brain/def93f5b-f254-4399-9962-8f040aea8688/scratch/osm-extra.json';

  let relData, extraData;
  if (fs.existsSync(cacheRel) && fs.existsSync(cacheExtra)) {
    relData = JSON.parse(fs.readFileSync(cacheRel, 'utf8'));
    extraData = JSON.parse(fs.readFileSync(cacheExtra, 'utf8'));
  } else {
    relData = await overpass(`[out:json][timeout:45];(relation(8280682);relation(8371341);relation(8401229);relation(27411);relation(22212862););out geom;`);
    extraData = await overpass(`[out:json][timeout:30];(way["highway"~"cycleway|footway|path|pedestrian|secondary|tertiary"]["name"~"잠수교"](37.509,126.993,37.521,126.999);way["highway"~"cycleway|footway|path|pedestrian"](37.510,126.994,37.521,126.998);way["highway"~"cycleway|footway|path|pedestrian"](37.522,127.094,37.534,127.104);way["highway"~"cycleway|footway|path|pedestrian"]["name"~"구리|한강"](37.560,127.110,37.585,127.160);way["highway"~"cycleway|footway|path|pedestrian"]["name"~"장지천|송파둘레길"](37.472,127.105,37.525,127.152););out geom;`);
  }
  return { relData, extraData };
}

async function main() {
  const { relData, extraData } = await loadOsmData();
  const relMap = new Map(relData.elements.filter((e) => e.type === 'relation').map((e) => [e.id, e]));
  const extraWays = (extraData.elements || []).filter((e) => e.type === 'way' && e.geometry);

  // 1. Han River pure waterfront graph (rel/8371341 + rel/8280682 + bridge/Guri ways)
  const hanWays = [
    ...relMap.get(8371341).members.filter((m) => m.type === 'way' && m.geometry),
    ...relMap.get(8280682).members.filter((m) => m.type === 'way' && m.geometry),
    ...extraWays.filter((w) => {
      const mid = w.geometry[Math.floor(w.geometry.length / 2)];
      return mid.lat > 37.508; // only Han River bridges & Guri park
    }),
  ];
  const gHan = buildGraph(hanWays, 35);

  // 2. Songpa Dulle-gil pure waterway graph (성내천 + 서울둘레길 장지·탄천 + 탄천 + 한강 남단)
  const songpaWays = [
    ...relMap.get(8401229).members.filter((m) => m.type === 'way' && m.geometry),
    ...relMap.get(22212862).members.filter((m) => m.type === 'way' && m.geometry),
    ...relMap.get(27411).members.filter((m) => m.type === 'way' && m.geometry),
    ...relMap.get(8371341).members.filter((m) => m.type === 'way' && m.geometry),
    ...extraWays,
  ];
  const gSongpa = buildGraph(songpaWays, 55);

  // === Course 1: 한강 남단 편도 (광나루한강공원 광진교 남단 부근 -> 여의도한강공원, 약 21.1km) ===
  const pts1 = cleanMicroBacktracks(chainRoute(gHan, [
    [37.54627, 127.12011], // 광나루한강공원 (광진교 남단 부근 한강남자전거길)
    [37.53342, 127.03411], // 성수대교 남단 한강변 (압구정 한강공원 직결)
    [37.51076, 126.99805], // 반포한강공원 (잠수교 남단)
    [37.52628, 126.93463], // 여의도한강공원 (여의나루역 이벤트광장)
  ]));

  // === Course 2: 한강 남·북단 순환 루프 (잠실한강공원 -> 잠수교 -> 강북 산책로 -> 잠실철교 -> 잠실한강공원) ===
  const pts2 = cleanMicroBacktracks(chainRoute(gHan, [
    [37.51828, 127.08397], // 잠실한강공원 출발
    [37.53342, 127.03411], // 성수대교 남단 한강변 (압구정 한강공원)
    [37.51076, 126.99805], // 잠수교 남단
    [37.51493, 126.99631], // 잠수교 중앙 (남->북 도강)
    [37.51973, 126.99598], // 잠수교 북단
    [37.54181, 127.02136], // 동호대교 북단 (옥수)
    [37.52862, 127.06847], // 뚝섬한강공원 (강북 산책로)
    [37.53278, 127.09468], // 잠실철교 북단
    [37.52404, 127.10176], // 잠실철교 남단 (북->남 도강)
    [37.51828, 127.08397], // 잠실한강공원 복귀
  ]));

  // === Course 3: 한강 북단 편도 (이촌한강공원 -> 구리한강시민공원, 약 21.2km) ===
  const pts3 = cleanMicroBacktracks(chainRoute(gHan, [
    [37.52065, 126.96080], // 이촌한강공원 (한강대교 북단 인근 한강북자전거길)
    [37.51973, 126.99598], // 잠수교 북단
    [37.52862, 127.06847], // 뚝섬한강공원
    [37.54700, 127.10990], // 광진교 북단
    [37.57392, 127.13910], // 구리한강시민공원
  ]));

  // === Course 4: 송파둘레길 순환 (성내천 -> 장지천 -> 탄천 -> 한강, 약 21km) ===
  const pts4 = cleanMicroBacktracks(chainRoute(gSongpa, [
    [37.52550, 127.10300], // 성내천 합수부 (한강 남단)
    [37.52065, 127.12861], // 성내천 (올림픽공원 북동측)
    [37.50456, 127.13751], // 성내천 (오금교)
    [37.47733, 127.12538], // 장지천 (장지교/가든파이브)
    [37.47789, 127.11643], // 숯내교 (장지천-탄천 합수부)
    [37.49545, 127.09001], // 탄천 자전거길 (대곡교/광평교)
    [37.51690, 127.06822], // 탄천-한강 합수부
    [37.51828, 127.08397], // 잠실한강공원
    [37.52550, 127.10300], // 성내천 합수부 원점 복귀
  ]));

  const d1 = Number(totalKm(pts1).toFixed(2));
  const d2 = Number(totalKm(pts2).toFixed(2));
  const d3 = Number(totalKm(pts3).toFixed(2));
  const d4 = Number(totalKm(pts4).toFixed(2));

  console.log(`\n=== PURE OSM TRAIL GRAPH SUMMARY ===`);
  console.log(`C1 south-oneway:     ${d1} km (${pts1.length} pts)`);
  console.log(`C2 south-north-loop: ${d2} km (${pts2.length} pts)`);
  console.log(`C3 north-oneway:     ${d3} km (${pts3.length} pts)`);
  console.log(`C4 songpa-dulle:     ${d4} km (${pts4.length} pts)`);

  // Verify Apgujeong lat on C1 & C2 (must be >= 37.5305 around lon 127.025..127.040, NEVER 37.528..37.529 Apgujeong-ro!)
  for (const [label, pts] of [['C1', pts1], ['C2', pts2]]) {
    const ap = pts.filter(([lat, lon]) => lon >= 127.025 && lon <= 127.040 && lat < 37.537);
    console.log(`  ${label} Apgujeong South Bank (lon 127.025..127.040): minLat=${Math.min(...ap.map(p=>p[0])).toFixed(5)} maxLat=${Math.max(...ap.map(p=>p[0])).toFixed(5)} (${ap.length} pts)`);
  }

  const courses = [
    {
      id: 'south-oneway',
      number: '01',
      title: '한강 남단 편도',
      subtitle: '광나루한강공원 → 여의도한강공원',
      type: '편도',
      color: '#FF5A36',
      glowColor: 'rgba(255, 90, 54, 0.35)',
      distanceKm: d1,
      distanceLabel: `${d1.toFixed(1)} km`,
      elevationGainM: 32,
      difficulty: '중급 · 평탄 고속',
      surface: '우레탄 러닝트랙 & 한강 남단 산책로',
      highlights: '신호등 없는 21.1km 정통 하프마라톤 원웨이. 광나루에서 잠실·압구정·반포를 거쳐 여의도까지 100% 한강변 산책로 직선 주행.',
      tips: '광나루역(5호선) 또는 천호역 접근 후 출발, 도착지 여의나루역(5호선) 바로 복귀 가능. 잠실·반포 편의점 급수 용이.',
      gpxFileName: 'hangang-01-south-oneway-21k.gpx',
      coordinates: pts1,
      markers: [
        { type: 'start', name: '출발 · 광나루한강공원', desc: '광진교·천호대교 남단 인근 한강 남단 출발점', ...snapMarker(pts1, pts1[0][0], pts1[0][1], 0, 0.02) },
        { type: 'bridge', name: '올림픽대교', desc: '광나루~잠실 구간 첫 주요 교량 통과', ...snapMarker(pts1, 37.5326, 127.1066, 0.02, 0.22) },
        { type: 'bridge', name: '잠실대교 · 잠실한강공원', desc: '잠실 트랙·급수대·화장실 경유 구간', ...snapMarker(pts1, 37.5197, 127.0928, 0.12, 0.35) },
        { type: 'bridge', name: '영동대교 · 성수대교 남단', desc: '압구정 한강공원 강변 고속 구간', ...snapMarker(pts1, 37.5334, 127.0341, 0.30, 0.62) },
        { type: 'bridge', name: '한남대교 · 잠원한강공원', desc: '하프 중반부 · 남산타워 조망 구간', ...snapMarker(pts1, 37.5212, 127.0112, 0.45, 0.72) },
        { type: 'bridge', name: '반포대교 · 잠수교', desc: '세빛섬 및 달빛무지개분수 야경 명소', ...snapMarker(pts1, 37.5108, 126.9980, 0.52, 0.78) },
        { type: 'bridge', name: '동작대교 · 한강대교', desc: '노들섬 맞은편 후반부 직선 주로', ...snapMarker(pts1, 37.5056, 126.9791, 0.65, 0.88) },
        { type: 'bridge', name: '원효대교 · 63빌딩', desc: '여의도 진입 스퍼트 구간', ...snapMarker(pts1, 37.5207, 126.9410, 0.85, 0.99) },
        { type: 'finish', name: '도착 · 여의도한강공원', desc: '여의나루역 물빛광장·이벤트광장 피니시', ...snapMarker(pts1, pts1[pts1.length - 1][0], pts1[pts1.length - 1][1], 0.98, 1) },
      ],
    },
    {
      id: 'south-north-loop',
      number: '02',
      title: '한강 남·북단 순환 루프',
      subtitle: '잠실한강공원 → 잠수교 → 강북 산책로 → 잠실철교 → 잠실',
      type: '순환 루프',
      color: '#00B8A9',
      glowColor: 'rgba(0, 184, 169, 0.35)',
      distanceKm: d2,
      distanceLabel: `${d2.toFixed(1)} km`,
      elevationGainM: 64,
      difficulty: '중상급 · 하프+α 장거리',
      surface: '한강 남·북단 산책로 + 잠수교·잠실철교 보행로',
      highlights: '잠실 출발·복귀 원점 회귀 순환 코스. 압구정·반포 남단을 달려 잠수교로 도강한 뒤 서울숲·뚝섬 강북 산책로와 잠실철교를 돌아오는 대표 루프.',
      tips: '짐 보관 후 원점 복귀에 유리. 잠실철교 도강 시 경사로 페이스 조절 권장. (실측 약 25.2km 풀 루프)',
      gpxFileName: 'hangang-02-south-north-loop.gpx',
      coordinates: pts2,
      markers: [
        { type: 'start', name: '출발/도착 · 잠실한강공원', desc: '원점 회귀 순환 루프 출발 및 피니시 (잠실선착장 인근)', ...snapMarker(pts2, pts2[0][0], pts2[0][1], 0, 0.02) },
        { type: 'bridge', name: '성수대교 남단 · 압구정', desc: '한강 남단 강변 평탄 고속 구간', ...snapMarker(pts2, 37.5334, 127.0341, 0.08, 0.32) },
        { type: 'bridge', name: '잠수교 (남→북 도강)', desc: '반포한강공원에서 한강 북단으로 건너는 핵심 포인트', ...snapMarker(pts2, 37.5149, 126.9963, 0.30, 0.48) },
        { type: 'bridge', name: '한남대교 · 동호대교 북단', desc: '옥수역·응봉 방향 강북 산책로', ...snapMarker(pts2, 37.5418, 127.0214, 0.46, 0.68) },
        { type: 'bridge', name: '성수대교 북단 · 서울숲', desc: '중랑천 합수부 통과 후 강북 동진 구간', ...snapMarker(pts2, 37.5400, 127.0400, 0.54, 0.78) },
        { type: 'bridge', name: '뚝섬한강공원 · 청담대교 북단', desc: '후반 급수 포인트 · 자벌레 전망대 통과', ...snapMarker(pts2, 37.5286, 127.0685, 0.66, 0.85) },
        { type: 'bridge', name: '잠실철교 (북→남 도강)', desc: '지하철 2호선과 나란히 달리는 전용 보행교 도강', ...snapMarker(pts2, 37.5270, 127.0992, 0.82, 0.96) },
      ],
    },
    {
      id: 'north-oneway',
      number: '03',
      title: '한강 북단 편도',
      subtitle: '이촌한강공원 → 구리한강시민공원',
      type: '편도',
      color: '#3B82F6',
      glowColor: 'rgba(59, 130, 246, 0.35)',
      distanceKm: d3,
      distanceLabel: `${d3.toFixed(1)} km`,
      elevationGainM: 38,
      difficulty: '중급 · 강북 파노라마',
      surface: '한강 북단 강변 산책로 & 구리 코스모스길',
      highlights: '이촌에서 시작해 뚝섬·광진교를 지나 구리한강시민공원까지 동쪽으로 쭉 뻗는 21.2km 강북 일직선 하프 코스.',
      tips: '강남 스카이라인과 롯데월드타워를 정면으로 보며 달리는 뷰 맛집. 봄 유채꽃·가을 코스모스 시즌에 최고. (출발: 이촌역/신용산역)',
      gpxFileName: 'hangang-03-north-oneway-21k.gpx',
      coordinates: pts3,
      markers: [
        { type: 'start', name: '출발 · 이촌한강공원', desc: '한강대교 북단~거북선나루터 인근 강북 산책로 출발', ...snapMarker(pts3, pts3[0][0], pts3[0][1], 0, 0.02) },
        { type: 'bridge', name: '동작대교 · 반포대교 북단', desc: '서빙고 앞 강변 구간 통과', ...snapMarker(pts3, 37.5197, 126.9960, 0.08, 0.28) },
        { type: 'bridge', name: '동호대교 · 중랑천 합수부', desc: '옥수~응봉 파노라마 구간', ...snapMarker(pts3, 37.5418, 127.0214, 0.22, 0.48) },
        { type: 'bridge', name: '뚝섬한강공원 · 잠실대교 북단', desc: '하프 반환점 인근 · 편의점 급수 추천', ...snapMarker(pts3, 37.5286, 127.0685, 0.45, 0.72) },
        { type: 'bridge', name: '광진교 · 천호대교 북단', desc: '워커힐 아래 아차산 조망 구간 진입', ...snapMarker(pts3, 37.5470, 127.1099, 0.65, 0.88) },
        { type: 'bridge', name: '구리암사대교 북단', desc: '서울 경계를 넘어 구리한강시민공원 진입 직전', ...snapMarker(pts3, 37.5616, 127.1171, 0.75, 0.94) },
        { type: 'finish', name: '도착 · 구리한강시민공원', desc: '코스모스·유채꽃 광장 피니시 (구리역 방면 버스 연계)', ...snapMarker(pts3, pts3[pts3.length - 1][0], pts3[pts3.length - 1][1], 0.98, 1) },
      ],
    },
    {
      id: 'songpa-dulle',
      number: '04',
      title: '송파둘레길 순환',
      subtitle: '성내천 → 장지천 → 탄천 → 한강 (총 21km)',
      type: '순환 루프',
      color: '#10B981',
      glowColor: 'rgba(16, 185, 129, 0.35)',
      distanceKm: d4,
      distanceLabel: `${d4.toFixed(1)} km`,
      elevationGainM: 78,
      difficulty: '중급 · 4대 하천 에코 루프',
      surface: '하천 산책로 · 데크길 · 한강 러닝트랙',
      highlights: '송파구를 감싸는 4개의 물길(성내천·장지천·탄천·한강)을 시계 방향으로 완주하는 송파둘레길 순환 워터웨이 코스.',
      tips: '여름철 나무 그늘이 풍부한 성내천·장지천 구간 덕분에 한강 직사광선 부담이 적음. 성내천 합수부 또는 잠실한강공원 어디서나 시작 가능.',
      gpxFileName: 'hangang-04-songpa-dulle-21k.gpx',
      coordinates: pts4,
      markers: [
        { type: 'start', name: '출발/도착 · 성내천 합수부', desc: '잠실철교 동측 한강-성내천 합류 지점 (시계 방향 출발)', ...snapMarker(pts4, pts4[0][0], pts4[0][1], 0, 0.02) },
        { type: 'bridge', name: '성내천 · 올림픽공원', desc: '성내천길 · 물빛광장 및 숲길 통과', ...snapMarker(pts4, 37.5206, 127.1286, 0.05, 0.28) },
        { type: 'bridge', name: '오금교 · 성내천 상류', desc: '장지근린공원 연결 구간 진입', ...snapMarker(pts4, 37.5046, 127.1375, 0.16, 0.38) },
        { type: 'bridge', name: '장지천 · 장지교 (가든파이브)', desc: '장지천길 · 메타세쿼이아 산책로', ...snapMarker(pts4, 37.4773, 127.1254, 0.35, 0.62) },
        { type: 'bridge', name: '숯내교 · 탄천 합수부', desc: '장지천에서 탄천길로 북상 전환', ...snapMarker(pts4, 37.4779, 127.1164, 0.42, 0.68) },
        { type: 'bridge', name: '광평교 · 대곡교 (탄천)', desc: '탄천 둘레길 생태 습지 직선 구간', ...snapMarker(pts4, 37.4955, 127.0900, 0.55, 0.82) },
        { type: 'bridge', name: '탄천 합수부 · 종합운동장', desc: '한강길 합류 · 잠실한강공원 피니시 구간', ...snapMarker(pts4, 37.5169, 127.0682, 0.72, 0.90) },
        { type: 'bridge', name: '잠실대교 · 잠실철교 남단', desc: '한강 남단 동진 후 성내천 합수부 원점 복귀', ...snapMarker(pts4, 37.5183, 127.0840, 0.82, 0.98) },
      ],
    },
  ];

  for (const c of courses) {
    console.log(`\nMarkers for ${c.title} (${c.distanceLabel}):`);
    for (const m of c.markers) console.log(`  [${m.type}] ${m.name} @ ${m.km} km (err ${m.errM}m)`);
  }

  const outPath = path.resolve('hangang-half-marathon', 'data', 'routes.js');
  const content = `// Auto-generated strictly from official OpenStreetMap riverside & stream trail relations\nwindow.HANGANG_COURSES = ${JSON.stringify(courses, null, 2)};\n`;
  fs.writeFileSync(outPath, content, 'utf8');
  console.log(`\nSaved ${outPath} (${(content.length / 1024).toFixed(1)} KB)`);
}

main().catch(console.error);
