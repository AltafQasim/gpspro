import { calculateDistanceKm } from '@/services/gpsService';
import { WaypointItem, decimalToDmm } from '@/services/waypointStore';

export interface GpxTrackPoint {
  lat: number;
  lon: number;
  time: string;
  speedKnots?: number;
}

export interface GpxTrackExportInput {
  name: string;
  color: string;
  distanceKm: number;
  points?: GpxTrackPoint[];
}

export interface ParsedGpxWaypoint {
  name: string;
  latitude: number;
  longitude: number;
  latDeg: string;
  latMin: string;
  latDir: 'N' | 'S';
  lonDeg: string;
  lonMin: string;
  lonDir: 'E' | 'W';
}

export interface ParsedGpxTrack {
  name: string;
  points: GpxTrackPoint[];
  distanceKm: number;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildWaypointsGpx(waypoints: WaypointItem[]): string {
  const wptsXml = waypoints
    .map((wp) => {
      const decLat =
        wp.latitude ??
        (parseFloat(wp.latDeg) + parseFloat(wp.latMin) / 60) * (wp.latDir === 'S' ? -1 : 1);
      const decLon =
        wp.longitude ??
        (parseFloat(wp.lonDeg) + parseFloat(wp.lonMin) / 60) * (wp.lonDir === 'W' ? -1 : 1);
      return `  <wpt lat="${decLat.toFixed(7)}" lon="${decLon.toFixed(7)}">
    <name>${escapeXml(wp.name)}</name>
    <sym>${escapeXml(wp.icon || 'Waypoint')}</sym>
    <time>${wp.createdAt || new Date().toISOString()}</time>
  </wpt>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="GPS Fishing RAHI Pro" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>Marine Fishing Waypoints</name>
    <time>${new Date().toISOString()}</time>
  </metadata>
${wptsXml}
</gpx>`;
}

export function buildTrackGpx(track: GpxTrackExportInput): string {
  const pointsXml =
    track.points && track.points.length > 0
      ? track.points
          .map(
            (p) => `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">
        <time>${p.time}</time>
        ${typeof p.speedKnots === 'number' ? `<speed>${(p.speedKnots * 0.514444).toFixed(2)}</speed>` : ''}
      </trkpt>`
          )
          .join('\n')
      : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="GPS Fishing RAHI Pro" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escapeXml(track.name)}</name>
    <desc>Marine Vessel Track recorded with GPS Fishing RAHI Pro</desc>
    <time>${new Date().toISOString()}</time>
  </metadata>
  <trk>
    <name>${escapeXml(track.name)}</name>
    <extensions>
      <lineColor>${escapeXml(track.color)}</lineColor>
      <distanceKm>${track.distanceKm}</distanceKm>
    </extensions>
    <trkseg>
${pointsXml}
    </trkseg>
  </trk>
</gpx>`;
}

function extractTagText(block: string, tag: string): string | null {
  const match = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return match ? match[1].trim() : null;
}

export function parseGpxXml(xml: string): {
  waypoints: ParsedGpxWaypoint[];
  tracks: ParsedGpxTrack[];
} {
  const waypoints: ParsedGpxWaypoint[] = [];
  const tracks: ParsedGpxTrack[] = [];

  if (!xml || typeof xml !== 'string') {
    return { waypoints, tracks };
  }

  // Parse <wpt lat="..." lon="...">...</wpt>
  const wptRegex = /<wpt\b([^>]*)>([\s\S]*?)<\/wpt>/gi;
  let wptMatch: RegExpExecArray | null;
  while ((wptMatch = wptRegex.exec(xml)) !== null) {
    const attrs = wptMatch[1];
    const body = wptMatch[2];
    const latMatch = attrs.match(/lat=["']([^"']+)["']/i);
    const lonMatch = attrs.match(/lon=["']([^"']+)["']/i);
    const lat = latMatch ? parseFloat(latMatch[1]) : NaN;
    const lon = lonMatch ? parseFloat(lonMatch[1]) : NaN;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const latDmm = decimalToDmm(lat, true);
    const lonDmm = decimalToDmm(lon, false);
    const name = extractTagText(body, 'name') || `Imported Spot #${waypoints.length + 1}`;
    waypoints.push({
      name,
      latitude: lat,
      longitude: lon,
      latDeg: latDmm.deg,
      latMin: latDmm.min,
      latDir: latDmm.dir as 'N' | 'S',
      lonDeg: lonDmm.deg,
      lonMin: lonDmm.min,
      lonDir: lonDmm.dir as 'E' | 'W',
    });
  }

  // Parse <trk> blocks (or standalone <trkpt> tags)
  const trkRegex = /<trk\b[^>]*>([\s\S]*?)<\/trk>/gi;
  const trkBlocks: string[] = [];
  let trkMatch: RegExpExecArray | null;
  while ((trkMatch = trkRegex.exec(xml)) !== null) {
    trkBlocks.push(trkMatch[1]);
  }
  if (trkBlocks.length === 0 && /<trkpt\b/i.test(xml)) {
    trkBlocks.push(xml);
  }

  trkBlocks.forEach((block, idx) => {
    const points: GpxTrackPoint[] = [];
    const ptRegex = /<trkpt\b([^>]*)(?:\/>|>([\s\S]*?)<\/trkpt>)/gi;
    let ptMatch: RegExpExecArray | null;
    while ((ptMatch = ptRegex.exec(block)) !== null) {
      const attrs = ptMatch[1];
      const body = ptMatch[2] || '';
      const latMatch = attrs.match(/lat=["']([^"']+)["']/i);
      const lonMatch = attrs.match(/lon=["']([^"']+)["']/i);
      const lat = latMatch ? parseFloat(latMatch[1]) : NaN;
      const lon = lonMatch ? parseFloat(lonMatch[1]) : NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

      const time = extractTagText(body, 'time') || new Date().toISOString();
      const speedRaw = extractTagText(body, 'speed');
      const speedMs = speedRaw ? parseFloat(speedRaw) : NaN;
      points.push({
        lat,
        lon,
        time,
        speedKnots: Number.isFinite(speedMs) ? Number((speedMs / 0.514444).toFixed(1)) : undefined,
      });
    }

    if (points.length > 0) {
      let distanceKm = 0;
      for (let i = 1; i < points.length; i++) {
        distanceKm += calculateDistanceKm(
          points[i - 1].lat,
          points[i - 1].lon,
          points[i].lat,
          points[i].lon
        );
      }
      const name = extractTagText(block, 'name') || `Imported GPX Route #${idx + 1}`;
      tracks.push({
        name,
        points,
        distanceKm: Number(distanceKm.toFixed(2)),
      });
    }
  });

  return { waypoints, tracks };
}
