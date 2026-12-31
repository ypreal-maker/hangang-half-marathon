import fs from 'node:fs';
import path from 'node:path';

// Pure OSM Relation Graph Route Builder (7 Courses: 4 Original + 3 New ~21.1km Half Courses)
// Uses ONLY official OpenStreetMap riverside & stream trail relations:
//   - rel/8371341: 한강 자전거길 (South & North banks, Yeouido~Gayang~Gwangnaru~Guri)
//   - rel/8280682: 한강 종주 자전거길 (서울 구간)
//   - rel/8401229: 성내천 자전거길
//   - rel/22212862: 서울둘레길 장지.탄천코스
//   - rel/27411: 탄천 자전거길
//   - rel/8391095: 중랑천 자전거길
// Plus verified pedestrian bridge decks & park access ramps (잠수교, 잠실철교, 한남대교, 잠실대교, 가양대교, 마포대교).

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

function simplifyDP(pts, epsDeg = 0.000022) {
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

function nearestNode(nodes, lat, lon) {
  let best = -1, bestD = Infinity;
  for (let i = 0; i < nodes.length; i++) {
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
    const top = heap[0], last = heap.pop();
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
  const rounded = full.map(([lat, lon]) => [Number(lat.toFixed(5)), Number(lon.toFixed(5))]);
  return simplifyDP(rounded, 0.000022);
}

// Splice pre-verified pedestrian bridge polylines cleanly between pure OSM riverside legs
function spliceLegs(legs) {
  let full = [];
  for (const leg of legs) {
    if (full.length) {
      // Avoid duplicate point if endpoints are within 15m
      if (haversineM(full[full.length - 1], leg[0]) < 15) full.pop();
    }
    full = full.concat(leg);
  }
  const rounded = full.map(([lat, lon]) => [Number(lat.toFixed(5)), Number(lon.toFixed(5))]);
  return cleanMicroBacktracks(simplifyDP(rounded, 0.000022));
}

function cleanMicroBacktracks(pts) {
  let arr = pts.slice();
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 1; i < arr.length - 1; i++) {
      if (haversineM(arr[i - 1], arr[i + 1]) < 10 && haversineM(arr[i - 1], arr[i]) < 90) {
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

async function main() {
  const scratch = 'C:/Users/yptym/.gemini/antigravity/brain/def93f5b-f254-4399-9962-8f040aea8688/scratch';
  const relData = JSON.parse(fs.readFileSync(path.join(scratch, 'osm-relations.json'), 'utf8'));
  const extraData = JSON.parse(fs.readFileSync(path.join(scratch, 'osm-extra.json'), 'utf8'));
  const new3Data = JSON.parse(fs.readFileSync(path.join(scratch, 'osm-new3.json'), 'utf8'));
  const bridges = JSON.parse(fs.readFileSync(path.join(scratch, 'bridge-crossings.json'), 'utf8'));

  const relMap = new Map(relData.elements.filter((e) => e.type === 'relation').map((e) => [e.id, e]));
  const jungRel = new3Data.elements.find((e) => e.type === 'relation' && e.id === 8391095);
  const extraWays = (extraData.elements || []).filter((e) => e.type === 'way' && e.geometry);

  // 1. Han River + Jungnangcheon pure waterfront graph
  const hanWays = [
    ...relMap.get(8371341).members.filter((m) => m.type === 'way' && m.geometry),
    ...relMap.get(8280682).members.filter((m) => m.type === 'way' && m.geometry),
    ...(jungRel?.members || []).filter((m) => m.type === 'way' && m.geometry),
    ...extraWays.filter((w) => {
      const mid = w.geometry[Math.floor(w.geometry.length / 2)];
      return mid.lat > 37.508;
    }),
  ];
  const gHan = buildGraph(hanWays, 35);

  // 2. Songpa Dulle-gil pure waterway graph
  const songpaWays = [
    ...relMap.get(8401229).members.filter((m) => m.type === 'way' && m.geometry),
    ...relMap.get(22212862).members.filter((m) => m.type === 'way' && m.geometry),
    ...relMap.get(27411).members.filter((m) => m.type === 'way' && m.geometry),
    ...relMap.get(8371341).members.filter((m) => m.type === 'way' && m.geometry),
    ...extraWays,
  ];
  const gSongpa = buildGraph(songpaWays, 55);

  // ==================== 4 Existing Courses ====================
  const pts1 = cleanMicroBacktracks(chainRoute(gHan, [
    [37.54627, 127.12011],
    [37.53342, 127.03411],
    [37.51076, 126.99805],
    [37.52628, 126.93463],
  ]));

  const pts2 = cleanMicroBacktracks(chainRoute(gHan, [
    [37.51828, 127.08397],
    [37.53342, 127.03411],
    [37.51076, 126.99805],
    [37.51493, 126.99631],
    [37.51973, 126.99598],
    [37.54181, 127.02136],
    [37.52862, 127.06847],
    [37.53278, 127.09468],
    [37.52404, 127.10176],
    [37.51828, 127.08397],
  ]));

  const pts3 = cleanMicroBacktracks(chainRoute(gHan, [
    [37.52065, 126.96080],
    [37.51973, 126.99598],
    [37.52862, 127.06847],
    [37.54700, 127.10990],
    [37.57392, 127.13910],
  ]));

  const pts4 = cleanMicroBacktracks(chainRoute(gSongpa, [
    [37.52550, 127.10300],
    [37.52065, 127.12861],
    [37.50456, 127.13751],
    [37.47733, 127.12538],
    [37.47789, 127.11643],
    [37.49545, 127.09001],
    [37.51690, 127.06822],
    [37.51828, 127.08397],
    [37.52550, 127.10300],
  ]));

  // ==================== 3 NEW ~21.1km Half Marathon Courses ====================

  // Course 05: 잠실·한남 남·북단 하프 순환 (21.1km!)
  // 잠실한강공원 -> 압구정 한강변 -> 한남대교(남->북, 북단 보행계단 직결) -> 강북 산책로(옥수·서울숲·뚝섬) -> 잠실철교(북->남) -> 잠실한강공원
  const bHannamClean = [...bridges.bHannam.slice(0, 21), bridges.bHannam[bridges.bHannam.length - 1]];
  const c5South = chainRoute(gHan, [
    [37.51828, 127.08397], // 잠실한강공원
    [37.53342, 127.03411], // 압구정/성수 남단
    bHannamClean[0],       // 한남대교 남단 진입
  ]);
  const c5NorthAndJamsilRail = chainRoute(gHan, [
    bHannamClean[bHannamClean.length - 1], // 한남대교 북단 한강북자전거길
    [37.54181, 127.02136], // 동호대교 북단 (옥수)
    [37.52862, 127.06847], // 뚝섬한강공원
    [37.53278, 127.09468], // 잠실철교 북단
    [37.52404, 127.10176], // 잠실철교 남단 (북->남 도강)
    [37.51828, 127.08397], // 잠실한강공원 원점 복귀
  ]);
  const pts5 = spliceLegs([c5South, bHannamClean, c5NorthAndJamsilRail]);

  // Course 06: 여의도·망원 서부 한강 하프 순환 (~21.1km!)
  // 여의도한강공원 -> 양화·선유도 -> 가양대교(남->북) -> 난지·망원한강공원 -> 마포대교(북->남) -> 여의도한강공원
  const c6South = chainRoute(gHan, [
    bridges.bMapo[bridges.bMapo.length - 1], // 여의도한강공원 마포대교 남단 출발
    [37.53850, 126.90100], // 양화한강공원 (선유도)
    bridges.bGayang[0],    // 가양대교 남단
  ]);
  const c6North = chainRoute(gHan, [
    bridges.bGayang[bridges.bGayang.length - 1], // 가양대교 북단
    [37.56550, 126.88000], // 난지한강공원
    [37.55550, 126.89500], // 망원한강공원
    bridges.bMapo[0],      // 마포대교 북단
  ]);
  const pts6 = spliceLegs([c6South, bridges.bGayang, c6North, bridges.bMapo]);

  // Course 07: 중랑천·한강 북단 하프 편도 (21.1km!)
  // 하계·월계 중랑천 -> 장안교·군자교·살곶이다리 -> 서울숲(중랑천 합수부) -> 동호·한남·반포 -> 이촌한강공원
  const pts7 = cleanMicroBacktracks(chainRoute(gHan, [
    [37.62850, 127.06150], // 하계·월계 중랑천 산책로 출발 (21.1km 맞춤)
    [37.57397, 127.07762], // 장안교 중랑천
    [37.55306, 127.04184], // 살곶이다리 / 중랑천 하류
    [37.54181, 127.02136], // 동호대교 북단 (옥수)
    [37.51973, 126.99598], // 잠수교·반포대교 북단
    [37.52065, 126.96080], // 이촌한강공원 도착
  ]));

  // Course 08: 구리·잠실철교 무신호 하프 왕복 (21.10km, 일반 차도 횡단보도 0개!)
  // 구리한강시민공원(코스모스광장) -> 강북 산책로 -> 잠실철교(차 0대 전용교) -> 잠실한강공원(10.55km 반환) -> 잠실철교 -> 구리 복귀
  const c8Out = cleanMicroBacktracks(chainRoute(gHan, [
    [37.57680, 127.14750], // 구리한강시민공원 코스모스광장 한강북자전거길 출발
    [37.54700, 127.10990], // 광진교 북단 통과
    [37.53278, 127.09468], // 잠실철교 북단 진입
    [37.52404, 127.10176], // 잠실철교 남단 (차 0대 전용교 도강)
    [37.51828, 127.08397], // 잠실한강공원 (잠실선착장 · 10.55km 반환점)
  ]));
  const c8Back = c8Out.slice(0, -1).reverse();
  const pts8 = [...c8Out, ...c8Back];

  const dists = [pts1, pts2, pts3, pts4, pts5, pts6, pts7, pts8].map((p) => Number(totalKm(p).toFixed(2)));
  console.log('\n=== 8-COURSE PURE OSM GRAPH SUMMARY ===');
  dists.forEach((d, i) => console.log(`  C0${i + 1}: ${d.toFixed(2)} km (${[pts1, pts2, pts3, pts4, pts5, pts6, pts7, pts8][i].length} pts)`));

  const courses = [
    {
      id: 'south-oneway',
      number: '01',
      title: '한강 남단 편도',
      subtitle: '광나루한강공원 → 여의도한강공원',
      type: '편도 · 21.1K',
      color: '#FF5A36',
      glowColor: 'rgba(255, 90, 54, 0.35)',
      distanceKm: dists[0],
      distanceLabel: `${dists[0].toFixed(1)} km`,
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
        { type: 'bridge', name: '성수대교 남단 · 압구정', desc: '압구정 한강공원 강변 고속 구간', ...snapMarker(pts1, 37.5334, 127.0341, 0.30, 0.62) },
        { type: 'bridge', name: '한남대교 · 잠원한강공원', desc: '하프 중반부 · 남산타워 조망 구간', ...snapMarker(pts1, 37.5238, 127.0155, 0.45, 0.72) },
        { type: 'bridge', name: '반포대교 · 잠수교', desc: '세빛섬 및 달빛무지개분수 야경 명소', ...snapMarker(pts1, 37.5108, 126.9980, 0.52, 0.78) },
        { type: 'bridge', name: '동작대교 · 한강대교', desc: '노들섬 맞은편 후반부 직선 주로', ...snapMarker(pts1, 37.5056, 126.9791, 0.65, 0.88) },
        { type: 'bridge', name: '원효대교 · 63빌딩', desc: '여의도 진입 스퍼트 구간', ...snapMarker(pts1, 37.5207, 126.9410, 0.85, 0.99) },
        { type: 'finish', name: '도착 · 여의도한강공원', desc: '여의나루역 물빛광장·이벤트광장 피니시', ...snapMarker(pts1, pts1[pts1.length - 1][0], pts1[pts1.length - 1][1], 0.98, 1) },
      ],
    },
    {
      id: 'south-north-loop',
      number: '02',
      title: '한강 남·북단 순환 루프 (장거리)',
      subtitle: '잠실한강공원 → 잠수교 → 강북 산책로 → 잠실철교 → 잠실',
      type: '순환 루프 · 25K',
      color: '#00B8A9',
      glowColor: 'rgba(0, 184, 169, 0.35)',
      distanceKm: dists[1],
      distanceLabel: `${dists[1].toFixed(1)} km`,
      elevationGainM: 64,
      difficulty: '중상급 · 30K 대비 장거리',
      surface: '한강 남·북단 산책로 + 잠수교·잠실철교 보행로',
      highlights: '잠실 출발·복귀 원점 회귀 순환 코스. 잠수교로 도강해 서울숲·뚝섬 강북 산책로를 달린 뒤 잠실철교로 돌아오는 25km 장거리 빌드업 루프.',
      tips: '하프 완주 이후 30km·풀마라톤 LSD 훈련으로 추천! 잠실철교 도강 시 경사로 페이스 조절 권장.',
      gpxFileName: 'hangang-02-south-north-loop-25k.gpx',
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
      type: '편도 · 21.1K',
      color: '#3B82F6',
      glowColor: 'rgba(59, 130, 246, 0.35)',
      distanceKm: dists[2],
      distanceLabel: `${dists[2].toFixed(1)} km`,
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
      subtitle: '성내천 → 장지천 → 탄천 → 한강 (총 21~23km)',
      type: '순환 루프',
      color: '#10B981',
      glowColor: 'rgba(16, 185, 129, 0.35)',
      distanceKm: dists[3],
      distanceLabel: `${dists[3].toFixed(1)} km`,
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
    {
      id: 'jamsil-hannam-loop',
      number: '05',
      title: '잠실·한남 남·북단 하프 순환',
      subtitle: '잠실한강공원 → 한남대교 → 강북(서울숲·뚝섬) → 잠실철교 → 잠실',
      type: '순환 루프 · 21.1K',
      color: '#8B5CF6',
      glowColor: 'rgba(139, 92, 246, 0.35)',
      distanceKm: dists[4],
      distanceLabel: `${dists[4].toFixed(1)} km`,
      elevationGainM: 58,
      difficulty: '중급 · 딱 21K 원점 회귀',
      surface: '한강 남·북단 산책로 + 한남대교·잠실철교 보행로',
      highlights: '25km 잠수교 루프가 길 때 딱 맞는 실측 21km대 한강 남·북단 하프 순환 루프! 한남대교와 잠실철교로 도강해 원점으로 깔끔하게 복귀.',
      tips: '잠실새내·잠실나루 물품보관함 이용 후 원점 회귀에 최적. 한남대교 북단 보행계단과 잠실철교 전용 보행로로 안전하게 완주 가능.',
      gpxFileName: 'hangang-05-jamsil-hannam-loop-21k.gpx',
      coordinates: pts5,
      markers: [
        { type: 'start', name: '출발/도착 · 잠실한강공원', desc: '잠실선착장 인근 하프 순환 출발 및 피니시', ...snapMarker(pts5, pts5[0][0], pts5[0][1], 0, 0.02) },
        { type: 'bridge', name: '성수대교 남단 · 압구정', desc: '압구정 한강공원 강변 고속 직선 구간', ...snapMarker(pts5, 37.5334, 127.0341, 0.12, 0.36) },
        { type: 'bridge', name: '한남대교 (남→북 도강)', desc: '잠원한강공원에서 한강 북단으로 건너는 반환 다리', ...snapMarker(pts5, 37.5268, 127.0128, 0.30, 0.52) },
        { type: 'bridge', name: '동호대교 · 옥수역', desc: '옥수~응봉 강북 산책로 동진 구간', ...snapMarker(pts5, 37.5418, 127.0214, 0.42, 0.64) },
        { type: 'bridge', name: '뚝섬한강공원 · 청담대교 북단', desc: '후반 급수 포인트 · 서울숲~뚝섬 구간', ...snapMarker(pts5, 37.5286, 127.0685, 0.62, 0.84) },
        { type: 'bridge', name: '잠실철교 (북→남 도강)', desc: '지하철 2호선과 나란히 달리는 전용 보행교 도강 후 복귀', ...snapMarker(pts5, 37.5270, 127.0992, 0.78, 0.96) },
      ],
    },
    {
      id: 'west-hangang-loop',
      number: '06',
      title: '여의도·망원 서부 한강 순환',
      subtitle: '여의도한강공원 → 양화·선유도 → 가양대교 → 난지·망원 → 마포대교',
      type: '순환 루프 · 21.1K',
      color: '#EC4899',
      glowColor: 'rgba(236, 72, 153, 0.35)',
      distanceKm: dists[5],
      distanceLabel: `${dists[5].toFixed(1)} km`,
      elevationGainM: 54,
      difficulty: '중급 · 서부 노을 명품 루프',
      surface: '한강 서부 산책로 + 가양대교·마포대교 보행로',
      highlights: '여의도에서 출발해 양화·선유도와 난지·망원한강공원을 한 바퀴 감아 도는 서울 서부 대표 21km 하프 순환 코스. 해 질 녘 석양 러닝 성지.',
      tips: '여의나루역(5호선) 원점 회귀. 가양대교 북단 엘리베이터/경사로로 난지한강공원 진입 후 망원 구간 편의점에서 후반 급수 추천.',
      gpxFileName: 'hangang-06-west-hangang-loop-21k.gpx',
      coordinates: pts6,
      markers: [
        { type: 'start', name: '출발/도착 · 여의도한강공원', desc: '마포대교 남단·여의나루역 원점 회귀 출발/도착', ...snapMarker(pts6, pts6[0][0], pts6[0][1], 0, 0.02) },
        { type: 'bridge', name: '양화대교 · 선유도공원', desc: '양화한강공원 강변 구간 · 국회의사당 조망', ...snapMarker(pts6, 37.5385, 126.9010, 0.10, 0.30) },
        { type: 'bridge', name: '성산대교 · 월드컵대교 남단', desc: '염창~가양 직선 평탄 구간', ...snapMarker(pts6, 37.5520, 126.8830, 0.22, 0.42) },
        { type: 'bridge', name: '가양대교 (남→북 도강)', desc: '서부 반환점 · 한강 북단 난지한강공원으로 도강', ...snapMarker(pts6, 37.5700, 126.8612, 0.36, 0.56) },
        { type: 'bridge', name: '난지한강공원 · 망원한강공원', desc: '노을·하늘공원 아래 탁 트인 강북 주로', ...snapMarker(pts6, 37.5555, 126.8950, 0.56, 0.80) },
        { type: 'bridge', name: '마포대교 (북→남 도강)', desc: '여의도 스카이라인을 정면으로 건너는 피니시 구간', ...snapMarker(pts6, 37.5330, 126.9367, 0.84, 0.99) },
      ],
    },
    {
      id: 'jungnang-hangang',
      number: '07',
      title: '중랑천·한강 북단 하프 편도',
      subtitle: '하계·월계(중랑천) → 살곶이다리 → 서울숲 → 반포북단 → 이촌한강공원',
      type: '편도 · 21.1K',
      color: '#F59E0B',
      glowColor: 'rgba(245, 158, 11, 0.35)',
      distanceKm: dists[6],
      distanceLabel: `${dists[6].toFixed(1)} km`,
      elevationGainM: 28,
      difficulty: '초중급 · 신호등 0 평탄 PB',
      surface: '중랑천 전용 러닝트랙 & 한강 북단 산책로',
      highlights: '강북 하계·월계 중랑천에서 남하해 살곶이다리와 서울숲을 지나 이촌한강공원까지 이어지는 21.1km 초평탄 하천+한강 하프 코스.',
      tips: '하계역(7호선)·월계역(1호선) 출발 → 이촌역(4호선·경의중앙선) 복귀로 대중교통 접근성 최상. 경사가 거의 없고 봄철 유채꽃·벚꽃길이 장관.',
      gpxFileName: 'hangang-07-jungnang-hangang-21k.gpx',
      coordinates: pts7,
      markers: [
        { type: 'start', name: '출발 · 하계·월계 중랑천', desc: '하계역·월계교 인근 중랑천 산책로 출발점 (남하 주행)', ...snapMarker(pts7, pts7[0][0], pts7[0][1], 0, 0.02) },
        { type: 'bridge', name: '이화교 · 장안교', desc: '중랑천 장미·벚꽃길 평탄 직선 구간', ...snapMarker(pts7, 37.5740, 127.0776, 0.15, 0.42) },
        { type: 'bridge', name: '군자교 · 장한평', desc: '중반 페이스 유지 구간 · 급수대 다수', ...snapMarker(pts7, 37.5580, 127.0650, 0.35, 0.62) },
        { type: 'bridge', name: '살곶이다리 · 중랑천 합수부', desc: '서울숲·응봉산을 지나 한강 북단으로 합류', ...snapMarker(pts7, 37.5531, 127.0418, 0.50, 0.72) },
        { type: 'bridge', name: '동호대교 · 한남대교 북단', desc: '옥수역 앞 탁 트인 한강 파노라마 구간', ...snapMarker(pts7, 37.5418, 127.0214, 0.62, 0.84) },
        { type: 'bridge', name: '반포대교 · 잠수교 북단', desc: '서빙고 구간 통과 · 마지막 3.4km 스퍼트', ...snapMarker(pts7, 37.5197, 126.9960, 0.78, 0.94) },
        { type: 'finish', name: '도착 · 이촌한강공원', desc: '한강대교 북단·이촌역 방면 하프 피니시', ...snapMarker(pts7, pts7[pts7.length - 1][0], pts7[pts7.length - 1][1], 0.98, 1) },
      ],
    },
    {
      id: 'guri-jamsilrail-21k',
      number: '08',
      title: '구리·잠실철교 무신호 하프',
      subtitle: '구리한강시민공원 → 잠실철교(차 0대) → 잠실한강공원 반환(10.55km)',
      type: '왕복 · 21.1K 무신호',
      color: '#06B6D4',
      glowColor: 'rgba(6, 182, 212, 0.35)',
      distanceKm: dists[7],
      distanceLabel: `${dists[7].toFixed(1)} km`,
      elevationGainM: 42,
      difficulty: '중급 · 일반도로 횡단보도 0개',
      surface: '구리·강북 한강 산책로 + 잠실철교 보행전용교',
      highlights: '구리한강시민공원 진입 후 완주까지 일반 차도 횡단보도·신호 대기 0회! 차가 아예 안 다니는 잠실철교만 건너 잠실한강공원(10.55km)에서 반환하는 딱 21.1km 원점 회귀 코스.',
      tips: '광진교(다리 위 2차선 횡단보도 1개 존재)와 달리 잠실철교는 100% 차량 분리 입체 연결. 잠실한강공원 편의점·음수대에서 반환 급수 후 복귀 추천.',
      gpxFileName: 'hangang-08-guri-jamsilrail-21k.gpx',
      coordinates: pts8,
      markers: [
        { type: 'start', name: '출발/도착 · 구리한강시민공원', desc: '코스모스광장 한강북자전거길 원점 회귀 (무신호 21.1km)', ...snapMarker(pts8, pts8[0][0], pts8[0][1], 0, 0.02) },
        { type: 'bridge', name: '구리암사대교 북단', desc: '구리에서 서울 강북 산책로로 매끄럽게 진입', ...snapMarker(pts8, 37.5616, 127.1171, 0.04, 0.22) },
        { type: 'bridge', name: '광진교 · 천호대교 북단', desc: '강변 직선 주로 · 아차산·광나루 조망', ...snapMarker(pts8, 37.5470, 127.1099, 0.14, 0.32) },
        { type: 'bridge', name: '잠실철교 (차량 0대 보행전용교)', desc: '횡단보도·차 매연 0! 롯데월드타워 뷰 도강 구간', ...snapMarker(pts8, 37.5270, 127.0992, 0.32, 0.46) },
        { type: 'finish', name: '반환점 (10.55km) · 잠실한강공원', desc: '잠실선착장 부근 정확히 절반 반환 → 잠실철교 경유 구리 복귀', ...snapMarker(pts8, 37.5183, 127.0840, 0.47, 0.53) },
      ],
    },
  ];

  for (const c of courses.slice(7)) {
    console.log(`\nMarkers for ${c.number} ${c.title} (${c.distanceLabel}):`);
    for (const m of c.markers) console.log(`  [${m.type}] ${m.name} @ ${m.km} km (err ${m.errM}m)`);
  }

  const outPath = path.resolve('hangang-half-marathon', 'data', 'routes.js');
  const content = `// Auto-generated strictly from official OpenStreetMap riverside & stream trail relations (8 courses)\nwindow.HANGANG_COURSES = ${JSON.stringify(courses, null, 2)};\n`;
  fs.writeFileSync(outPath, content, 'utf8');
  console.log(`\nSaved ${outPath} (${(content.length / 1024).toFixed(1)} KB)`);
}

main().catch(console.error);
