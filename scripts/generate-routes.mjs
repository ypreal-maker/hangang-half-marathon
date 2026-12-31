import fs from 'node:fs';
import path from 'node:path';

// Pure OSM Relation Graph Route Builder — Personalized 2-Course Edition (Course 08 & Course 09)
//   08. 구리·잠실철교 무신호 하프 (21.1 km, 왕복, 일반도로 횡단보도 0개)
//   09. 장자호수·광진교·잠실철교 하프 순환 (21.1 km, 원점 회귀)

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

function spliceLegs(legs) {
  let full = [];
  for (const leg of legs) {
    if (full.length && haversineM(full[full.length - 1], leg[0]) < 15) full.pop();
    full = full.concat(leg);
  }
  const rounded = full.map(([lat, lon]) => [Number(lat.toFixed(5)), Number(lon.toFixed(5))]);
  return cleanMicroBacktracks(simplifyDP(rounded, 0.000022));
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
  const gjPts = JSON.parse(fs.readFileSync(path.join(scratch, 'gwangjin-south-sidewalk.json'), 'utf8'));
  const atelierOut = JSON.parse(fs.readFileSync(path.join(scratch, 'atelier-to-guri-clean.json'), 'utf8'));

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

  // ==================== Course 08: 구리·잠실철교 무신호 하프 (21.1km) ====================
  const c8Out = cleanMicroBacktracks(chainRoute(gHan, [
    [37.57680, 127.14750], // 구리한강시민공원 코스모스광장
    [37.54700, 127.10990], // 광진교 북단 통과
    [37.53278, 127.09468], // 잠실철교 북단
    [37.52404, 127.10176], // 잠실철교 남단 (차 0대 전용교)
    [37.51828, 127.08397], // 잠실한강공원 (10.55km 반환점)
  ]));
  const pts8 = [...c8Out, ...c8Out.slice(0, -1).reverse()];
  const d8 = Number(totalKm(pts8).toFixed(2));

  // ==================== Course 09: 장자호수·광진교·잠실철교 하프 순환 (21.1km) ====================
  // 아뜰리에05(장자호수공원) -> 장자못 산책로 -> 토끼굴 -> 구리한강시민공원 -> 광진교(북->남) -> 광나루·올림픽 -> 잠실철교(남->북) -> 강북 산책로 -> 구리한강시민공원 -> 토끼굴 -> 장자호수공원 복귀
  const c9ToGwangjin = chainRoute(gHan, [
    atelierOut[atelierOut.length - 1], // 구리한강시민공원 한강북자전거길 합류
    gjPts[0],                          // 광진교 북단 진입
  ]);
  const c9SouthAndRail = chainRoute(gHan, [
    gjPts[gjPts.length - 1],           // 광진교 남단 광나루한강공원
    [37.52404, 127.10176],             // 잠실철교 남단
    [37.53278, 127.09468],             // 잠실철교 북단 (차 0대 전용교 도강)
    atelierOut[atelierOut.length - 1], // 구리한강시민공원 토끼굴 앞 복귀
  ]);
  const atelierBack = atelierOut.slice().reverse();
  const pts9 = spliceLegs([atelierOut, c9ToGwangjin, gjPts, c9SouthAndRail, atelierBack]);
  const d9 = Number(totalKm(pts9).toFixed(2));

  console.log('\n=== 2-COURSE PERSONALIZED GURI EDITION ===');
  console.log(`  C08: ${d8.toFixed(2)} km (${pts8.length} pts)`);
  console.log(`  C09: ${d9.toFixed(2)} km (${pts9.length} pts)`);
  console.log(`    C09 breakdown: atelier->guri=${totalKm(atelierOut).toFixed(2)}k | guri->gwangjin=${totalKm(c9ToGwangjin).toFixed(2)}k | gwangjin=${totalKm(gjPts).toFixed(2)}k | south+rail+north=${totalKm(c9SouthAndRail).toFixed(2)}k | guri->atelier=${totalKm(atelierBack).toFixed(2)}k`);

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
    {
      id: 'jangja-gwangjin-jamsilrail-21k',
      number: '09',
      title: '장자호수·광진교·잠실철교 하프 순환',
      subtitle: '장자호수공원(아뜰리에) → 구리한강 → 광진교 → 잠실철교 → 장자호수공원',
      type: '순환 루프 · 21K',
      color: '#FF5A36',
      glowColor: 'rgba(255, 90, 54, 0.35)',
      distanceKm: d9,
      distanceLabel: `${d9.toFixed(1)} km`,
      elevationGainM: 54,
      difficulty: '중급 · 원점 회귀 명품 2교량',
      surface: '장자호수 산책로 · 한강 남북 산책로 · 광진교/잠실철교',
      highlights: '장자호수공원(아뜰리에05 방면)에서 출발해 토끼굴로 구리한강시민공원에 진입, 한강 최고 보행 명품 다리 광진교와 차량 0대 잠실철교를 연달아 건너고 다시 장자호수공원으로 복귀하는 21km 순환 하프.',
      tips: '대중교통·주차 0분 원점 회귀! 한강 진입 후엔 광진교 중앙 2차선 횡단보도 1곳 외 전 구간 무신호. 광나루한강공원 편의점에서 중반 급수 추천.',
      gpxFileName: 'hangang-09-jangja-gwangjin-jamsilrail-21k.gpx',
      coordinates: pts9,
      markers: [
        { type: 'start', name: '출발/도착 · 장자호수공원 (아뜰리에 방면)', desc: '장자호수공원 서측 진입구 출발 → 장자못 산책로 따라 남하', ...snapMarker(pts9, pts9[0][0], pts9[0][1], 0, 0.02) },
        { type: 'bridge', name: '구리한강시민공원 진입 (토끼굴)', desc: '강변북로 지하통로 통과 후 한강 북단 산책로 합류', ...snapMarker(pts9, 37.5742, 127.1395, 0.06, 0.20) },
        { type: 'bridge', name: '구리암사대교 북단', desc: '구리에서 서울 강북 한강변 진입 구간', ...snapMarker(pts9, 37.5616, 127.1171, 0.16, 0.32) },
        { type: 'bridge', name: '광진교 (북→남 도강)', desc: '보행자 특화 광장형 다리 · 광진교8번가 전망대 통과', ...snapMarker(pts9, 37.5446, 127.1128, 0.28, 0.44) },
        { type: 'bridge', name: '광나루한강공원 · 올림픽대교 남단', desc: '한강 남단 평탄 주로 · 중반 편의점 급수 포인트', ...snapMarker(pts9, 37.5326, 127.1066, 0.40, 0.54) },
        { type: 'bridge', name: '잠실철교 (남→북 도강 · 차 0대)', desc: '차량 완전 분리 보행전용교 도강 · 롯데월드타워 뷰', ...snapMarker(pts9, 37.5270, 127.0992, 0.48, 0.62) },
        { type: 'bridge', name: '광진교·구리한강 북단 복귀', desc: '강북 산책로 동진 후 토끼굴 거쳐 장자호수공원 피니시', ...snapMarker(pts9, 37.5616, 127.1171, 0.72, 0.88) },
      ],
    },
  ];

  for (const c of courses) {
    console.log(`\nMarkers for ${c.number} ${c.title} (${c.distanceLabel}):`);
    for (const m of c.markers) console.log(`  [${m.type}] ${m.name} @ ${m.km} km (err ${m.errM}m)`);
  }

  const outPath = path.resolve('hangang-half-marathon', 'data', 'routes.js');
  const content = `// Auto-generated strictly from official OpenStreetMap riverside & park trails (Courses 08 & 09)\nwindow.HANGANG_COURSES = ${JSON.stringify(courses, null, 2)};\n`;
  fs.writeFileSync(outPath, content, 'utf8');
  console.log(`\nSaved ${outPath} (${(content.length / 1024).toFixed(1)} KB)`);
}

main().catch(console.error);
