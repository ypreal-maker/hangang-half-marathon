import fs from 'node:fs';
import path from 'node:path';

// Personalized Guri Half Marathon Route Builder (Single Final Course: 10)
//   10. 장자호수·광진교·잠실대교·잠실철교 21.1K 딱맞춤 (21.1 km 공원 원점 회귀)
//       — Built from actual half-marathon GPS (privacy-trimmed at Jangja Lake Park),
//         routing along the waterfront Han River park promenade (잠실나루나들목 수변 산책로,
//         completely off Olympic-daero/Jamsil-daegyo JC) to 잠실대교 남단 turnaround,
//         then directly into 잠실철교 남단 승강기 (elevator) and back across 잠실철교!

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

function simplifyDP(pts, epsDeg = 0.00003) {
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

function spliceLegs(legs, epsDeg = 0.00003) {
  let full = [];
  for (const leg of legs) {
    if (!leg.length) continue;
    if (full.length && haversineM(full[full.length - 1], leg[0]) < 20) full.pop();
    full = full.concat(leg);
  }
  const rounded = full.map(([lat, lon]) => [Number(lat.toFixed(5)), Number(lon.toFixed(5))]);
  return cleanMicroBacktracks(simplifyDP(rounded, epsDeg));
}

function trimPolylineToMeters(pts, targetM) {
  if (pts.length < 2) return pts;
  const out = [pts[0]];
  let cum = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = haversineM(pts[i - 1], pts[i]);
    if (cum + seg >= targetM) {
      const t = seg === 0 ? 0 : (targetM - cum) / seg;
      out.push([
        pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]),
        pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1]),
      ]);
      return out;
    }
    out.push(pts[i]);
    cum += seg;
  }
  return out;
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
  const jamsilOsm = JSON.parse(fs.readFileSync(path.join(scratch, 'jamsil_park_osm.json'), 'utf8'));
  const todayPts = JSON.parse(fs.readFileSync(path.join(scratch, 'today-25575425637-pts.json'), 'utf8'));

  const relMap = new Map(relData.elements.filter((e) => e.type === 'relation').map((e) => [e.id, e]));
  const extraWays = (extraData.elements || []).filter((e) => e.type === 'way' && e.geometry);
  const wayById = new Map(jamsilOsm.elements.filter((e) => e.type === 'way' && e.geometry).map((w) => [w.id, w]));

  const getWayPts = (id, rev = false) => {
    const w = wayById.get(id);
    if (!w) throw new Error(`Missing OSM way/${id}`);
    const pts = w.geometry.map((p) => [p.lat, p.lon]);
    return rev ? pts.reverse() : pts;
  };

  const hanWays = [
    ...relMap.get(8371341).members.filter((m) => m.type === 'way' && m.geometry),
    ...relMap.get(8280682).members.filter((m) => m.type === 'way' && m.geometry),
    ...extraWays.filter((w) => {
      const mid = w.geometry[Math.floor(w.geometry.length / 2)];
      return mid.lat > 37.508;
    }),
  ];
  const gHan = buildGraph(hanWays, 35);

  // ==================== Extract Privacy-Safe Park-to-Park Real GPS Base ====================
  // Trim strictly at Jangja Lake Park (near Atelier 05, all lat <= 37.5856)
  const endPt = todayPts[todayPts.length - 1];
  let iParkStart = 86;
  let bestD = Infinity;
  for (let i = 60; i < 140; i++) {
    const d = haversineM([todayPts[i].lat, todayPts[i].lon], [endPt.lat, endPt.lon]);
    if (d < bestD) { bestD = d; iParkStart = i; }
  }

  // Real GPS segment A: 장자호수공원(아뜰리에) -> 521생태체험장 -> 서측 토끼굴 -> 구리리틀야구장 -> 광진교 남측 무횡단보도 직결
  const iAfterGwangjin = todayPts.findIndex((p, i) => i > 550 && p.lat < 37.5418);
  const segParkToGwangjinS = todayPts.slice(iParkStart, iAfterGwangjin + 1).map((p) => [p.lat, p.lon]);
  const gwangjinSouthPt = segParkToGwangjinS[segParkToGwangjinS.length - 1];

  // Real GPS segment C: 잠실철교 남단 승강기 하부 입구(idx 886) -> 승강기 탑승 -> 잠실철교 보행로 -> 강북 -> 장자호수공원
  const segElevToParkEnd = todayPts.slice(886).map((p) => [p.lat, p.lon]);

  // Clean south bank segment B1: 광진교 남단 -> 광나루한강공원 -> 성내천 합수부 동측 보행·자전거교 진입 (37.52460, 127.10221)
  const seongnaeEastPt = [37.52460, 127.10221];
  const segGwangjinToSeongnae = chainRoute(gHan, [
    gwangjinSouthPt,
    [37.52600, 127.10460],
    seongnaeEastPt,
  ]);

  // Clean Waterfront Promenade Spur: 성내천 합수부 동측 -> 성내천 보행·자전거교 -> 잠실나루나들목 한강 수변 초록 공원 산책로 -> 잠실대교 남단
  // Uses strictly waterfront footpaths (way/883763443 + way/867123108 + way/867123106 + way/883763439 + way/883763440 + way/868252973 + way/939392359)
  // Completely off Olympic-daero / Jamsil-daegyo JC!
  const w867123108Rev = getWayPts(867123108, true).slice(2); // starts cleanly at shared node [37.5223657, 127.0984531]
  const w868252973Short = getWayPts(868252973, false).slice(0, 2).reverse(); // [37.5206126, 127.0950554] -> [37.5203062, 127.094445]
  const fullWaterfrontOut = spliceLegs(
    [
      getWayPts(1279543743, true), // 37.52460,127.10221 -> 37.52445,127.10209
      getWayPts(472294448, true),  // 성내천 보행·자전거교 (37.52445,127.10209 -> 37.52362,127.10143)
      getWayPts(865185853, true).slice(0, 3), // 37.52362,127.10143 -> 37.52345,127.10121
      getWayPts(883763443, true),  // 수변 산책로 동측 (37.52347,127.10114 -> 37.52237,127.09845)
      w867123108Rev,               // 잠실나루나들목 수변 산책로 (37.52237,127.09845 -> 37.52184,127.09638)
      getWayPts(867123106, true),  // 37.52184,127.09638 -> 37.52175,127.09601
      getWayPts(883763439, false), // 수변 산책로 서측 (37.52175,127.09601 -> 37.52071,127.09499)
      getWayPts(883763440, false), // 37.52071,127.09499 -> 37.52061,127.09506
      w868252973Short,             // 37.52061,127.09506 -> 37.52031,127.09444 (잠실대교 하부 진입)
      getWayPts(939392359, true),  // 잠실대교 하부 통과 -> 잠실한강공원 수변
    ],
    0.000012
  );

  // Clean final spur into 잠실철교 남단 승강기 on return: 성내천 동측 합수부 -> way/531414192 -> 승강기 하부 (37.52451, 127.10149)
  const segSeongnaeToElev = getWayPts(531414192, false); // [37.52463,127.10217] -> [37.52442,127.10144]

  // Measure base distance without turnaround to calibrate exact 21.12 km half marathon!
  const basePts = spliceLegs([segParkToGwangjinS, segGwangjinToSeongnae, segSeongnaeToElev, segElevToParkEnd], 0.000035);
  const baseKm = totalKm(basePts);
  const neededOneWayM = Math.max(200, ((21.13 - baseKm) / 2) * 1000);
  const waterfrontOut = trimPolylineToMeters(fullWaterfrontOut, neededOneWayM);
  const waterfrontBack = waterfrontOut.slice(0, -1).reverse();
  const turnPt = waterfrontOut[waterfrontOut.length - 1];

  const pts10 = spliceLegs(
    [
      segParkToGwangjinS,
      segGwangjinToSeongnae,
      waterfrontOut,
      waterfrontBack,
      segSeongnaeToElev,
      segElevToParkEnd,
    ],
    0.000025
  );
  const d10 = Number(totalKm(pts10).toFixed(2));

  // Verify privacy: NO point north of 37.5860 (Jangja Lake Park boundary)
  const maxLat10 = Math.max(...pts10.map((p) => p[0]));
  if (maxLat10 > 37.5860) throw new Error(`Privacy guard triggered! maxLat10=${maxLat10}`);

  console.log('\n=== PERSONALIZED SINGLE-COURSE GURI HALF EDITION (Course 10) ===');
  console.log(`  Base park loop (no spur):   ${baseKm.toFixed(2)} km`);
  console.log(`  Waterfront spur one-way:    ${(totalKm(waterfrontOut)).toFixed(3)} km (turn at ${turnPt[0].toFixed(5)}, ${turnPt[1].toFixed(5)})`);
  console.log(`  C10 Final Total Distance:   ${d10.toFixed(2)} km (${pts10.length} pts) | maxLat=${maxLat10.toFixed(5)}`);

  const courses = [
    {
      id: 'jangja-gwangjin-jamsilbridge-21k',
      number: '10',
      title: '장자호수·광진교·잠실대교 21.1K 딱맞춤',
      subtitle: '장자호수공원 → 광진교 → 잠실 수변 산책로(반환) → 잠실철교 승강기 → 복귀',
      type: '순환 루프 · 공원 딱 21.1K',
      color: '#8B5CF6',
      glowColor: 'rgba(139, 92, 246, 0.35)',
      distanceKm: d10,
      distanceLabel: `${d10.toFixed(1)} km`,
      elevationGainM: 122,
      difficulty: '중급 · 공원 출발/도착 21.1K',
      surface: '장자호수 산책로 · 한강 수변 보행로 · 광진교/잠실철교 승강기',
      highlights: '장자호수공원(아뜰리에 방면) 출발·도착 자체로 정확히 21.1km 하프마라톤 완성! 성내천 보행교를 지나 올림픽대로 옆이 아닌 한강 물가 수변 공원 산책로(잠실나루나들목)로 잠실대교 남단까지 다녀온 뒤 잠실철교 남단 승강기로 올라가 도강합니다.',
      tips: '광나루→성내천 보행교 건넌 직후 오른편(강변 쪽) 초록 수변 산책로로 진입해 잠실대교 남단에서 반환하세요. 복귀 시 성내천 보행교를 다시 건너자마자 좌측 80m 직진하면 잠실철교 남단 승강기 바로 앞입니다!',
      gpxFileName: 'hangang-10-jangja-gwangjin-jamsilbridge-21k.gpx',
      coordinates: pts10,
      markers: [
        { type: 'start', name: '출발/도착 · 장자호수공원 (아뜰리에 방면)', desc: '공원 입구 출발·도착 자체로 정확히 21.1km 하프 완주!', ...snapMarker(pts10, pts10[0][0], pts10[0][1], 0, 0.02) },
        { type: 'bridge', name: '구리리틀야구장 · 한강 합류 (서측 토끼굴)', desc: '521생태체험장 서측 길 → 강변북로 토끼굴 통과 최단 진입로', ...snapMarker(pts10, 37.5734, 127.1318, 0.06, 0.20) },
        { type: 'bridge', name: '광진교 남측 보행로 (북→남 무횡단보도)', desc: '북단 지하보도→광진교 남측 보행로 직결! 다리 위 횡단보도 없이 광나루 하강', ...snapMarker(pts10, 37.5446, 127.1130, 0.24, 0.40) },
        { type: 'bridge', name: '잠실대교 남단 · 수변 반환점 (21.1K 거리맞춤)', desc: '잠실나루나들목 강변 초록 수변 산책로로 잠실대교 남단까지 평탄 직진 후 반환!', ...snapMarker(pts10, turnPt[0], turnPt[1], 0.44, 0.56) },
        { type: 'bridge', name: '잠실철교 남단 승강기 (엘리베이터 탑승!)', desc: '반환 복귀 후 성내천 보행교 건너 좌측 80m 직진 → 승강기 타고 잠실철교 보행로 진입', ...snapMarker(pts10, 37.5245, 127.1015, 0.52, 0.65) },
        { type: 'bridge', name: '잠실철교 (남→북 도강 · 차 0대)', desc: '승강기 하차 후 차량 완전 분리 보행전용교 도강 → 강북 산책로 동진 복귀', ...snapMarker(pts10, 37.5280, 127.0992, 0.55, 0.68) },
        { type: 'bridge', name: '구리한강 복귀 (서측 토끼굴)', desc: '구리리틀야구장 옆 서측 토끼굴 통과 후 장자호수공원 피니시', ...snapMarker(pts10, 37.5734, 127.1318, 0.80, 0.94) },
      ],
    },
  ];

  for (const c of courses) {
    console.log(`\nMarkers for ${c.number} ${c.title} (${c.distanceLabel}):`);
    for (const m of c.markers) console.log(`  [${m.type}] ${m.name} @ ${m.km} km (err ${m.errM}m)`);
  }

  const outPath = path.resolve('hangang-half-marathon', 'data', 'routes.js');
  const content = `// Auto-generated personalized Guri Half Marathon route (Course 10 — privacy-safe)\nwindow.HANGANG_COURSES = ${JSON.stringify(courses, null, 2)};\n`;
  fs.writeFileSync(outPath, content, 'utf8');
  console.log(`\nSaved ${outPath} (${(content.length / 1024).toFixed(1)} KB)`);
}

main().catch(console.error);
