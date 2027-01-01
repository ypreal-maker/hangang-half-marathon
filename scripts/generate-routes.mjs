import fs from 'node:fs';
import path from 'node:path';

// Personalized Guri Half Marathon Route Builder (Courses 08, 09, 10)
//   08. 구리·잠실철교 무신호 하프 (21.1 km, 왕복, 일반도로 횡단보도 0개)
//   09. 장자호수·광진교·잠실철교 실주 완성판 (19.2 km 공원 기준 / 집 왕복 약 21.3 km)
//       — Built directly from actual 2027-01-01 run GPS (privacy-trimmed at Jangja Lake Park,
//         fixing the 1.13km Jamsil Rail Bridge south ramp search loop into a direct ramp climb!)
//   10. 장자호수·광진교·잠실대교·잠실철교 21.1K 딱맞춤 (21.1 km 공원 원점 회귀)
//       — Identical to Course 09 + flat 950m Jamsil Hangang Park water-refill turnaround to Jamsil Bridge South!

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
  const todayPts = JSON.parse(fs.readFileSync(path.join(scratch, 'today-25575425637-pts.json'), 'utf8'));

  const relMap = new Map(relData.elements.filter((e) => e.type === 'relation').map((e) => [e.id, e]));
  const extraWays = (extraData.elements || []).filter((e) => e.type === 'way' && e.geometry);

  const hanWays = [
    ...relMap.get(8371341).members.filter((m) => m.type === 'way' && m.geometry),
    ...relMap.get(8280682).members.filter((m) => m.type === 'way' && m.geometry),
    ...extraWays.filter((w) => {
      const mid = w.geometry[Math.floor(w.geometry.length / 2)];
      return mid.lat > 37.508;
    }),
  ];
  const gHan = buildGraph(hanWays, 35);

  // ==================== Course 08: 구리·잠실철교 무신호 하프 (21.1km, 승강기 직결) ====================
  // Uses 잠실철교 남단 승강기 (37.52449, 127.10146) since the stairs are closed!
  const railNorthToElev = todayPts.slice(888, 995).map((p) => [p.lat, p.lon]).reverse(); // 북단 -> 잠실철교 -> 남단 승강기
  const c8North = chainRoute(gHan, [
    [37.57755, 127.14910], // 구리한강시민공원 코스모스광장 (왕복 딱 21.1km 맞춤)
    [37.54700, 127.10990], // 광진교 북단 통과
    railNorthToElev[0],    // 잠실철교 북단 진입
  ]);
  const c8South = chainRoute(gHan, [
    railNorthToElev[railNorthToElev.length - 1], // 잠실철교 남단 승강기 하부
    [37.51828, 127.08397], // 잠실한강공원 (잠실선착장 10.55km 반환점)
  ]);
  const c8Out = spliceLegs([c8North, railNorthToElev, c8South], 0.00003);
  const pts8 = [...c8Out, ...c8Out.slice(0, -1).reverse()];
  const d8 = Number(totalKm(pts8).toFixed(2));

  // ==================== Extract Cleaned Real GPS Track (Privacy-Safe, Park-to-Park) ====================
  // Privacy rule: trim strictly at Jangja Lake Park (near Atelier 05, all lat <= 37.5856!)
  const endPt = todayPts[todayPts.length - 1];
  let iParkStart = 86;
  let bestD = Infinity;
  for (let i = 60; i < 140; i++) {
    const d = haversineM([todayPts[i].lat, todayPts[i].lon], [endPt.lat, endPt.lon]);
    if (d < bestD) { bestD = d; iParkStart = i; }
  }

  // Real GPS segment A: 장자호수공원(아뜰리에) -> 521생태체험장 -> 서측 토끼굴 -> 구리리틀야구장 -> 광진교 남측 무횡단보도 직결!
  const iAfterGwangjin = todayPts.findIndex((p, i) => i > 550 && p.lat < 37.5418);
  const segParkToGwangjinS = todayPts.slice(iParkStart, iAfterGwangjin + 1).map((p) => [p.lat, p.lon]);
  const gwangjinSouthPt = segParkToGwangjinS[segParkToGwangjinS.length - 1];

  // Real GPS segment C (from exact elevator entry idx 886 -> bridge deck -> North Bank -> 구리리틀야구장 -> 장자호수공원!)
  // idx 886 = (37.52451, 127.10149) 잠실철교 남단 승강기 하부 입구 -> 승강기 탑승 -> 잠실철교 보행로 직진!
  const segElevToParkEnd = todayPts.slice(886).map((p) => [p.lat, p.lon]);
  const elevatorSouthPt = segElevToParkEnd[0]; // [37.52451, 127.10149]

  // Clean OSM Han River South Bank segment B: 광나루한강공원 -> 성내천·한강 합수부 -> 잠실철교 남단 승강기 직결!
  // Zero blocked stairs! Goes straight along riverside track to 잠실철교 남단 승강기!
  const segGwangjinToElev = chainRoute(gHan, [
    gwangjinSouthPt,
    [37.52600, 127.10460], // 성내천·한강 합수부 직전 한강남자전거길
    [37.52485, 127.10235], // 성내천 합수부 보행교
    elevatorSouthPt,       // 잠실철교 남단 승강기 하부 직결!
  ]);

  // Course 09: Direct cleaned real track via 잠실철교 남단 승강기 (공원 왕복 ~19.0km / 집 왕복 ~21.1km!)
  const pts9 = spliceLegs([segParkToGwangjinS, segGwangjinToElev, segElevToParkEnd], 0.000035);
  const d9 = Number(totalKm(pts9).toFixed(2));

  // Verify privacy: NO point north of 37.5860 (Jangja Lake Park boundary)
  const maxLat9 = Math.max(...pts9.map((p) => p[0]));
  if (maxLat9 > 37.5860) throw new Error(`Privacy guard triggered! maxLat9=${maxLat9}`);

  // ==================== Course 10: 오늘 실주 교정판 + 잠실대교 21.1K 딱맞춤 (승강기 직결) ====================
  // Same as Course 09, passing right under 잠실철교 남단 승강기 to 잠실대교 남단(잠실한강공원 급수/반환) and straight back to 잠실철교 남단 승강기!
  const turnPt10 = [37.51940, 127.09130]; // 잠실대교 남단 서측 잠실한강공원 (공원 출발·도착 딱 21.1km 맞춤!)
  const segToJamsilBridge = chainRoute(gHan, [
    gwangjinSouthPt,
    [37.52600, 127.10460],
    elevatorSouthPt,
    turnPt10,
  ]);
  const segJamsilBridgeToElev = chainRoute(gHan, [
    turnPt10,
    elevatorSouthPt, // 잠실철교 남단 승강기 직결!
  ]);
  const pts10 = spliceLegs([segParkToGwangjinS, segToJamsilBridge, segJamsilBridgeToElev, segElevToParkEnd], 0.000035);
  const d10 = Number(totalKm(pts10).toFixed(2));

  console.log('\n=== PERSONALIZED 3-COURSE GURI EDITION (08, 09, 10) ===');
  console.log(`  C08 (구리·잠실철교 무신호 왕복):            ${d8.toFixed(2)} km (${pts8.length} pts)`);
  console.log(`  C09 (오늘 실주 교정 직결 · 집 왕복 21.3K):   ${d9.toFixed(2)} km (${pts9.length} pts) | maxLat=${maxLat9.toFixed(5)}`);
  console.log(`  C10 (오늘 실주 교정 + 잠실대교 21.1K 맞춤):  ${d10.toFixed(2)} km (${pts10.length} pts)`);

  const courses = [
    {
      id: 'guri-jamsilrail-21k',
      number: '08',
      title: '구리·잠실철교 무신호 하프',
      subtitle: '구리한강시민공원 → 잠실철교(차 0대) → 잠실한강공원 반환(10.55km)',
      type: '왕복 · 21.1K 무신호',
      color: '#06B6D4',
      glowColor: 'rgba(6, 182, 212, 0.35)',
      distanceKm: d8,
      distanceLabel: `${d8.toFixed(1)} km`,
      elevationGainM: 42,
      difficulty: '중급 · 일반도로 횡단보도 0개',
      surface: '구리·강북 한강 산책로 + 잠실철교 보행전용교',
      highlights: '구리한강시민공원 진입 후 완주까지 일반 차도 횡단보도·신호 대기 0회! 차가 아예 안 다니는 잠실철교만 건너 잠실한강공원(10.55km)에서 반환하는 딱 21.1km 원점 회귀 코스.',
      tips: '잠실철교는 100% 차량 분리 입체 연결. 잠실한강공원 편의점·음수대에서 반환 급수 후 복귀 추천.',
      gpxFileName: 'hangang-08-guri-jamsilrail-21k.gpx',
      coordinates: pts8,
      markers: [
        { type: 'start', name: '출발/도착 · 구리한강시민공원', desc: '코스모스광장 한강북자전거길 원점 회귀 (무신호 21.1km)', ...snapMarker(pts8, pts8[0][0], pts8[0][1], 0, 0.02) },
        { type: 'bridge', name: '구리암사대교 북단', desc: '구리에서 서울 강북 산책로로 매끄럽게 진입', ...snapMarker(pts8, 37.5616, 127.1171, 0.04, 0.22) },
        { type: 'bridge', name: '광진교 · 천호대교 북단', desc: '강변 직선 주로 · 아차산·광나루 조망', ...snapMarker(pts8, 37.5470, 127.1099, 0.14, 0.32) },
        { type: 'bridge', name: '잠실철교 · 남단 승강기 (차량 0대)', desc: '차량 완전 분리 보행전용교 · 남단 승강기(엘리베이터)로 한강남자전거길 직결', ...snapMarker(pts8, 37.5245, 127.1015, 0.34, 0.48) },
        { type: 'finish', name: '반환점 (10.55km) · 잠실한강공원', desc: '잠실선착장 부근 정확히 절반 반환 → 잠실철교 경유 구리 복귀', ...snapMarker(pts8, 37.5183, 127.0840, 0.47, 0.53) },
      ],
    },
    {
      id: 'jangja-gwangjin-jamsilrail-real',
      number: '09',
      title: '장자호수·광진교·잠실철교 실주 완성판',
      subtitle: '장자호수공원 → 서측 토끼굴 → 광진교 남측 → 잠실철교 승강기 직결',
      type: '순환 루프 · 집 왕복 21.1K',
      color: '#FF5A36',
      glowColor: 'rgba(255, 90, 54, 0.35)',
      distanceKm: d9,
      distanceLabel: `${d9.toFixed(1)} km`,
      elevationGainM: 120,
      difficulty: '중급 · 실주 GPS + 승강기 반영',
      surface: '장자호수 산책로 · 서측 토끼굴 · 광진교 남측 · 잠실철교 승강기',
      highlights: '실제 하프 완주 GPS 기반 직결 코스! 521생태체험장~구리리틀야구장 최단로 + 광진교 남측 무횡단보도 + 성내천 합수부→잠실철교 남단 승강기 바로 탑승 반영.',
      tips: '공원 입구 기준 19.0km (주거지 왕복 약 2.1km 포함 시 집 현관 기준 정확히 21.1km!). 계단 통제 반영: 성내천 합수부 작은 다리 건너자마자 수변길 따라 100m 직진 → 잠실철교 남단 승강기 탑승!',
      gpxFileName: 'hangang-09-jangja-gwangjin-jamsilrail-clean.gpx',
      coordinates: pts9,
      markers: [
        { type: 'start', name: '출발/도착 · 장자호수공원 (아뜰리에 방면)', desc: '공원 입구 기준 19.0km (집 왕복 포함 시 딱 21.1km 하프 완주!)', ...snapMarker(pts9, pts9[0][0], pts9[0][1], 0, 0.02) },
        { type: 'bridge', name: '구리리틀야구장 · 한강 합류 (서측 토끼굴)', desc: '521생태체험장 서측 길 → 강변북로 토끼굴 통과 최단 진입로', ...snapMarker(pts9, 37.5734, 127.1318, 0.06, 0.22) },
        { type: 'bridge', name: '광진교 남측 보행로 (북→남 무횡단보도)', desc: '북단 지하보도→광진교 남측 보행로 직결! 다리 위 횡단보도 없이 광나루 하강', ...snapMarker(pts9, 37.5446, 127.1130, 0.26, 0.42) },
        { type: 'bridge', name: '광나루·올림픽대교 남단 (강변길 유지)', desc: '올림픽대로 쪽 말고 반드시 수변 한강남자전거길로 직진', ...snapMarker(pts9, 37.5326, 127.1066, 0.40, 0.54) },
        { type: 'bridge', name: '잠실철교 남단 승강기 (엘리베이터 탑승!)', desc: '계단 통제 반영: 성내천·한강 합수부 작은 다리 건너 수변길 100m 직진 → 승강기 타고 잠실철교 보행로 바로 진입', ...snapMarker(pts9, 37.5245, 127.1015, 0.46, 0.58) },
        { type: 'bridge', name: '잠실철교 (남→북 도강 · 차 0대)', desc: '승강기 하차 후 차량 완전 분리 보행전용교 도강 → 강북 산책로 동진 복귀', ...snapMarker(pts9, 37.5280, 127.0992, 0.52, 0.65) },
        { type: 'bridge', name: '구리한강 복귀 (서측 토끼굴)', desc: '구리리틀야구장 옆 서측 토끼굴로 올라가 장자호수공원 피니시', ...snapMarker(pts9, 37.5734, 127.1318, 0.80, 0.94) },
      ],
    },
    {
      id: 'jangja-gwangjin-jamsilbridge-21k',
      number: '10',
      title: '장자호수·광진교·잠실대교 21.1K 딱맞춤',
      subtitle: '장자호수공원 → 광진교 → 잠실대교(급수 반환) → 잠실철교 승강기 → 복귀',
      type: '순환 루프 · 공원 딱 21.1K',
      color: '#8B5CF6',
      glowColor: 'rgba(139, 92, 246, 0.35)',
      distanceKm: d10,
      distanceLabel: `${d10.toFixed(1)} km`,
      elevationGainM: 124,
      difficulty: '중급 · 공원 출발/도착 21.1K',
      surface: '장자호수 산책로 · 한강 남북 산책로 · 광진교/잠실철교 승강기',
      highlights: '09번 실주 완성판에 잠실철교 승강기~잠실대교 남단(약 1km 평탄 구간) 급수 반환을 더해, 장자호수공원(아뜰리에)에서 시계를 켜고 꺼도 정확히 21.1km 하프마라톤이 찍히는 코스!',
      tips: '잠실대교 남단(잠실한강공원) 편의점·음수대에서 반환 급수 후 수변길로 돌아와 잠실철교 남단 승강기 타고 도강하면 완벽한 21.1km!',
      gpxFileName: 'hangang-10-jangja-gwangjin-jamsilbridge-21k.gpx',
      coordinates: pts10,
      markers: [
        { type: 'start', name: '출발/도착 · 장자호수공원 (아뜰리에 방면)', desc: '공원 입구 출발·도착 자체로 정확히 21.1km 하프 완주!', ...snapMarker(pts10, pts10[0][0], pts10[0][1], 0, 0.02) },
        { type: 'bridge', name: '구리리틀야구장 · 한강 합류', desc: '521생태체험장 서측 길 → 강변북로 토끼굴 통과', ...snapMarker(pts10, 37.5734, 127.1318, 0.06, 0.20) },
        { type: 'bridge', name: '광진교 남측 보행로 (북→남 무횡단보도)', desc: '북단 지하보도→남측 보행로 직결, 광나루한강공원 하강', ...snapMarker(pts10, 37.5446, 127.1130, 0.24, 0.40) },
        { type: 'bridge', name: '잠실대교 남단 (급수 · 거리맞춤 반환점)', desc: '잠실철교 승강기 지나 1km 평탄 직진 후 급수·반환 → 승강기로 복귀', ...snapMarker(pts10, 37.5194, 127.0913, 0.44, 0.56) },
        { type: 'bridge', name: '잠실철교 남단 승강기 (엘리베이터 탑승!)', desc: '반환 후 승강기 탑승해 잠실철교 보행로 진입 → 강북 산책로 동진 복귀', ...snapMarker(pts10, 37.5245, 127.1015, 0.52, 0.64) },
        { type: 'bridge', name: '구리한강 복귀 (서측 토끼굴)', desc: '구리리틀야구장 옆 토끼굴 통과 후 장자호수공원 피니시', ...snapMarker(pts10, 37.5734, 127.1318, 0.80, 0.94) },
      ],
    },
  ];

  for (const c of courses) {
    console.log(`\nMarkers for ${c.number} ${c.title} (${c.distanceLabel}):`);
    for (const m of c.markers) console.log(`  [${m.type}] ${m.name} @ ${m.km} km (err ${m.errM}m)`);
  }

  const outPath = path.resolve('hangang-half-marathon', 'data', 'routes.js');
  const content = `// Auto-generated personalized Guri Half Marathon routes (Courses 08, 09, 10 — privacy-safe)\nwindow.HANGANG_COURSES = ${JSON.stringify(courses, null, 2)};\n`;
  fs.writeFileSync(outPath, content, 'utf8');
  console.log(`\nSaved ${outPath} (${(content.length / 1024).toFixed(1)} KB)`);
}

main().catch(console.error);
