import type { SceneRenderProps } from '../sceneTypes';

/* ============================================================================
 * H. AURORA BOREALIS — Moving emerald/teal/violet aurora ribbons crossing the
 *    starry sky, mountain silhouettes, pine forest, reflective glacial lake.
 * ============================================================================ */
export function AuroraBorealisScene({ layer }: SceneRenderProps) {
  const showBg = layer === 'bg' || layer === 'full';
  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="ab-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#040B14" />
          <stop offset="56%" stopColor="#091C2B" />
          <stop offset="100%" stopColor="#0D2C3A" />
        </linearGradient>
        <linearGradient id="ab-ribbon-1" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor="#2EE6A6" stopOpacity="0.82" />
          <stop offset="48%" stopColor="#35D0E0" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#9A6DFF" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="ab-ribbon-2" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor="#42E8B8" stopOpacity="0.68" />
          <stop offset="60%" stopColor="#5C9CFF" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#9A6DFF" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="ab-lake" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0F3B42" />
          <stop offset="100%" stopColor="#06121C" />
        </linearGradient>
      </defs>

      {showBg && (
        <g>
          <rect width="1200" height="420" fill="url(#ab-sky)" />

          {/* Crisp Arctic Stars */}
          {[
            [80, 42], [180, 74], [320, 32], [460, 62], [610, 28],
            [740, 58], [890, 36], [1040, 66], [1140, 40], [240, 128], [970, 118],
          ].map(([x, y], i) => (
            <circle key={`abs-${i}`} cx={x} cy={y} r="1.4" fill="#E8FFF8" opacity="0.8" />
          ))}

          {/* Dramatic flowing Northern Lights Aurora Ribbons */}
          <g className="qg-scene-anim qg-scene-aurora">
            <path
              d="M -60 220 Q 160 80 390 164 T 820 112 T 1260 176 L 1260 40 Q 940 0 680 60 T 140 24 L -60 80 Z"
              fill="url(#ab-ribbon-1)"
            />
          </g>
          <g className="qg-scene-anim qg-scene-aurora" style={{ animationDelay: '-6s' }}>
            <path
              d="M -40 250 Q 220 120 480 202 T 960 140 T 1240 198 L 1240 72 Q 920 40 620 98 T 80 58 L -40 112 Z"
              fill="url(#ab-ribbon-2)"
              opacity="0.72"
            />
          </g>

          {/* Mountain Silhouettes */}
          <path
            d="M 0 330 L 160 224 L 310 310 L 490 198 L 690 302 L 880 212 L 1060 296 L 1200 240 L 1200 356 L 0 356 Z"
            fill="#07131E"
          />

          {/* Dark pine tree silhouette line */}
          <path
            d="M0,348 L22,318 L44,348 L64,310 L86,348 L108,322 L128,348 L156,304 L182,348 L980,348 L1006,306 L1030,348 L1056,314 L1080,348 L1110,298 L1138,348 L1164,318 L1200,348 L1200,360 L0,360 Z"
            fill="#050D15"
          />

          {/* Reflective Glacial Lake */}
          <rect y="348" width="1200" height="72" fill="url(#ab-lake)" />
          <ellipse cx="420" cy="382" rx="210" ry="20" fill="#2EE6A6" opacity="0.22" />
          <ellipse cx="810" cy="378" rx="180" ry="18" fill="#5C9CFF" opacity="0.2" />
          <path d="M 220 374 Q 440 364 660 378 T 1040 376" fill="none" stroke="#9BFFD8" strokeWidth="1.6" opacity="0.28" />
        </g>
      )}
    </svg>
  );
}

/* ============================================================================
 * I. MIDNIGHT AMETHYST — Deep cosmic sky, nebula clouds, constellations,
 *    glowing crescent moon, purple atmospheric lighting.
 * ============================================================================ */
export function MidnightAmethystScene({ layer }: SceneRenderProps) {
  const showBg = layer === 'bg' || layer === 'full';
  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="ma-sky" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#0C0818" />
          <stop offset="52%" stopColor="#1E1338" />
          <stop offset="100%" stopColor="#2F184B" />
        </linearGradient>
        <radialGradient id="ma-nebula-1" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#B86BFF" stopOpacity="0.46" />
          <stop offset="55%" stopColor="#6D44BA" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#1E1338" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="ma-nebula-2" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FF75C3" stopOpacity="0.34" />
          <stop offset="60%" stopColor="#5C3FA8" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#1E1338" stopOpacity="0" />
        </radialGradient>
      </defs>

      {showBg && (
        <g>
          <rect width="1200" height="420" fill="url(#ma-sky)" />
          <ellipse cx="420" cy="180" rx="340" ry="150" fill="url(#ma-nebula-1)" />
          <ellipse cx="860" cy="230" rx="280" ry="130" fill="url(#ma-nebula-2)" />

          {/* Glowing Crescent Moon */}
          <circle cx="960" cy="112" r="88" fill="#D4B0FF" opacity="0.18" />
          <circle cx="960" cy="112" r="38" fill="#F2E4FF" />
          <circle cx="976" cy="100" r="34" fill="#180F2E" />

          {/* Constellation lines & diamond stars */}
          <g stroke="#D9C2FF" strokeWidth="0.9" opacity="0.42" fill="none">
            <polyline points="170,120 265,86 352,148 446,112 522,168" />
            <polyline points="670,96 742,146 822,118" />
          </g>
          {[
            [170, 120], [265, 86], [352, 148], [446, 112], [522, 168],
            [670, 96], [742, 146], [822, 118],
          ].map(([x, y], i) => (
            <circle key={`mac-${i}`} cx={x} cy={y} r="3" fill="#F7EEFF" />
          ))}

          {/* Distant velvety cloud horizon */}
          <path d="M 0 344 Q 280 302 580 346 Q 900 304 1200 338 L 1200 420 L 0 420 Z" fill="#140B24" />
        </g>
      )}
    </svg>
  );
}

/* ============================================================================
 * J. SAKURA EVENING — Traditional Japanese pagoda silhouette, Fuji-inspired
 *    distant peaks, glowing twilight moon, sakura branches, warm lanterns.
 * ============================================================================ */
export function SakuraEveningScene({ layer }: SceneRenderProps) {
  const showBg = layer === 'bg' || layer === 'full';
  const showFg = layer === 'fg' || layer === 'full';
  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="sk-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#140E21" />
          <stop offset="56%" stopColor="#2F1C3A" />
          <stop offset="100%" stopColor="#693650" />
        </linearGradient>
        <radialGradient id="sk-moon" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFF0EA" stopOpacity="0.96" />
          <stop offset="48%" stopColor="#F4A4C0" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#F4A4C0" stopOpacity="0" />
        </radialGradient>
      </defs>

      {showBg && (
        <g>
          <rect width="1200" height="420" fill="url(#sk-sky)" />

          {/* Glowing Evening Moon */}
          <circle cx="620" cy="156" r="142" fill="url(#sk-moon)" />
          <circle cx="620" cy="156" r="60" fill="#FFEFF2" />

          {/* Distant Fuji-inspired Mountain */}
          <path d="M 160 364 Q 420 264 560 206 L 680 206 Q 820 264 1080 364 Z" fill="#23162F" />
          <path d="M 560 206 L 680 206 L 722 246 L 672 232 L 622 252 L 570 232 L 520 246 Z" fill="#F6E6EE" opacity="0.65" />

          {/* Layered twilight ridge */}
          <path d="M 0 342 Q 300 310 620 346 Q 940 312 1200 340 L 1200 420 L 0 420 Z" fill="#170E21" />

          {/* Traditional Tiered Japanese Pagoda Silhouette */}
          <g transform="translate(965, 344)">
            <line x1="0" y1="-218" x2="0" y2="-182" stroke="#130B1A" strokeWidth="3.5" />
            {[
              { y: -176, w: 48 },
              { y: -140, w: 64 },
              { y: -102, w: 80 },
              { y: -62, w: 96 },
            ].map((tier, i) => (
              <g key={`pgt-${i}`}>
                <path
                  d={`M ${-tier.w} ${tier.y} Q 0 ${tier.y - 22} ${tier.w} ${tier.y} L ${tier.w * 0.72} ${tier.y + 8} L ${-tier.w * 0.72} ${tier.y + 8} Z`}
                  fill="#120A1A"
                />
                <rect x={-tier.w * 0.44} y={tier.y + 8} width={tier.w * 0.88} height="28" fill="#150C1E" />
                <rect x={-tier.w * 0.2} y={tier.y + 15} width={tier.w * 0.4} height="12" fill="#FFBD8A" opacity="0.52" rx="1" />
              </g>
            ))}
            <rect x="-48" y="-26" width="96" height="32" fill="#120A1A" />
          </g>
        </g>
      )}

      {showFg && (
        <g>
          {/* Framing Sakura Tree Branches */}
          <path d="M 0 64 Q 124 88 260 54 Q 332 42 390 76" fill="none" stroke="#1E101E" strokeWidth="8" strokeLinecap="round" />
          <path d="M 1200 106 Q 1080 122 982 96" fill="none" stroke="#1E101E" strokeWidth="6" strokeLinecap="round" />
          {[
            [62, 66, 20], [134, 72, 24], [210, 58, 22], [278, 52, 18], [344, 62, 20],
            [1140, 108, 22], [1076, 114, 24], [1018, 102, 18],
          ].map(([x, y, r], i) => (
            <circle key={`skb-${i}`} cx={x} cy={y} r={r} fill={i % 2 === 0 ? '#F7A3C2' : '#FFD4E5'} opacity="0.88" />
          ))}

          {/* Hanging Soft Paper Lanterns */}
          {[
            [156, 112],
            [274, 96],
          ].map(([x, y], i) => (
            <g key={`skl-${i}`} className="qg-scene-anim qg-scene-glow" style={{ animationDelay: `${i * 1.1}s` }}>
              <line x1={x} y1={y - 36} x2={x} y2={y - 14} stroke="#36222E" strokeWidth="1.4" />
              <circle cx={x} cy={y} r="28" fill="#FFB07C" opacity="0.22" />
              <ellipse cx={x} cy={y} rx="11" ry="15" fill="#FF987A" />
              <rect x={x - 6} y={y - 16} width="12" height="3" fill="#2A1624" />
              <rect x={x - 6} y={y + 13} width="12" height="3" fill="#2A1624" />
            </g>
          ))}
        </g>
      )}
    </svg>
  );
}

/* ============================================================================
 * K. CYBERPUNK NEON — Futuristic megacity skyline, illuminated window grids,
 *    restrained cyan/magenta neon accents, perspective horizon grid, rings.
 * ============================================================================ */
export function CyberpunkNeonScene({ layer }: SceneRenderProps) {
  const showBg = layer === 'bg' || layer === 'full';
  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="cp-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#070814" />
          <stop offset="56%" stopColor="#12142B" />
          <stop offset="100%" stopColor="#26143A" />
        </linearGradient>
        <linearGradient id="cp-horizon" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FF3EC8" stopOpacity="0" />
          <stop offset="100%" stopColor="#FF3EC8" stopOpacity="0.3" />
        </linearGradient>
      </defs>

      {showBg && (
        <g>
          <rect width="1200" height="420" fill="url(#cp-sky)" />
          <rect y="180" width="1200" height="160" fill="url(#cp-horizon)" />

          {/* Holographic concentric geometric rings */}
          <g transform="translate(880, 152)" opacity="0.45" className="qg-scene-anim qg-scene-glow">
            <circle r="76" fill="none" stroke="#2BE3FF" strokeWidth="1.2" strokeDasharray="10 6" />
            <circle r="54" fill="none" stroke="#FF4AC2" strokeWidth="1" strokeDasharray="24 8" />
            <circle r="32" fill="#2BE3FF" opacity="0.1" />
          </g>

          {/* Detailed Futuristic Megacity Skyline */}
          <path
            d="M0,336 L0,236 L58,236 L58,194 L112,194 L112,262 L152,262 L152,162 L214,162 L214,228 L260,228 L260,122 L284,102 L308,122 L308,266 L360,266 L360,204 L424,204 L424,254 L486,254 L486,178 L556,178 L556,246 L632,246 L632,148 L698,148 L698,218 L754,218 L754,264 L828,264 L828,186 L902,186 L902,246 L962,246 L962,130 L1026,130 L1026,208 L1088,208 L1088,162 L1152,162 L1152,238 L1200,238 L1200,336 Z"
            fill="#0A0D1C"
          />

          {/* Neon architectural trim lines */}
          <line x1="260" y1="122" x2="260" y2="280" stroke="#2BE3FF" strokeWidth="1.8" opacity="0.72" />
          <line x1="308" y1="122" x2="308" y2="280" stroke="#FF4AC2" strokeWidth="1.6" opacity="0.62" />
          <line x1="632" y1="148" x2="632" y2="300" stroke="#2BE3FF" strokeWidth="1.6" opacity="0.65" />
          <line x1="962" y1="130" x2="962" y2="310" stroke="#FF4AC2" strokeWidth="1.8" opacity="0.7" />
          <line x1="1026" y1="130" x2="1026" y2="310" stroke="#2BE3FF" strokeWidth="1.4" opacity="0.58" />
          <line x1="152" y1="162" x2="214" y2="162" stroke="#2BE3FF" strokeWidth="2" opacity="0.75" />
          <line x1="486" y1="178" x2="556" y2="178" stroke="#FF4AC2" strokeWidth="2" opacity="0.65" />

          {/* Perspective Neon Grid Horizon */}
          <rect y="336" width="1200" height="84" fill="#0B0918" />
          <g stroke="#2BE3FF" strokeWidth="1" opacity="0.34">
            <line x1="0" y1="336" x2="1200" y2="336" stroke="#FF4AC2" strokeWidth="1.8" opacity="0.75" />
            <line x1="0" y1="350" x2="1200" y2="350" />
            <line x1="0" y1="368" x2="1200" y2="368" />
            <line x1="0" y1="392" x2="1200" y2="392" />
            {[-420, -240, -90, 60, 210, 360, 510, 660, 810, 960, 1110, 1260].map((x, i) => (
              <line key={`cpg-${i}`} x1="600" y1="336" x2={x} y2="420" />
            ))}
          </g>
        </g>
      )}
    </svg>
  );
}

/* ============================================================================
 * L. GEORGIAN HIGHLANDS — Crown jewel original cultural illustration:
 *    - Majestic Caucasus peaks (Kazbegi/Ushba inspired)
 *    - Green mountain slopes & alpine valley clouds
 *    - Traditional Svanetian stone watchtowers (სვანური კოშკები) & mountain village
 *    - Winding mountain pass road
 *    - Subtle traditional Georgian geometric ornament border
 *    - Tasteful integrated foreground ledge featuring clearly illustrated
 *      GEORGIAN KHINKALI (pleated dough dumplings steaming on a plate) and
 *      GEORGIAN MTSVADI (skewered meat grilling on a traditional mangal with embers).
 * ============================================================================ */
export function GeorgianHighlandsScene({ layer, compact }: SceneRenderProps) {
  const showBg = layer === 'bg' || layer === 'full';
  const showFg = layer === 'fg' || layer === 'full';

  const drawSvanTower = (x: number, y: number, h: number, w: number, key: string) => (
    <g key={key} transform={`translate(${x}, ${y})`}>
      {/* Slightly tapering stone tower body */}
      <polygon
        points={`${-w / 2},0 ${w / 2},0 ${w * 0.41},${-h} ${-w * 0.41},${-h}`}
        fill="#6B655D"
        stroke="#2E2A25"
        strokeWidth="1"
      />
      {/* Shadowed side face for 3D architectural depth */}
      <polygon
        points={`${w * 0.14},0 ${w / 2},0 ${w * 0.41},${-h} ${w * 0.12},${-h}`}
        fill="#4A453F"
        opacity="0.72"
      />
      {/* Characteristic Georgian machicolation crown & slate pitched roof */}
      <rect x={-w * 0.46} y={-h - 7} width={w * 0.92} height="8" rx="1" fill="#59534C" />
      <polygon points={`${-w * 0.52},${-h - 7} 0,${-h - 19} ${w * 0.52},${-h - 7}`} fill="#32383D" />
      {/* Arched upper loopholes & warm window */}
      <rect x={-w * 0.22} y={-h + 5} width="3" height="6" rx="1.5" fill="#1E1B18" />
      <rect x={w * 0.08} y={-h + 5} width="3" height="6" rx="1.5" fill="#1E1B18" />
      <rect x={-w * 0.14} y={-h * 0.58} width="5" height="7" rx="1" fill="#FFD98C" opacity="0.82" />
    </g>
  );

  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="ge-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0E1D2B" />
          <stop offset="52%" stopColor="#264359" />
          <stop offset="100%" stopColor="#6D8690" />
        </linearGradient>
        <radialGradient id="ge-sun" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFF0C6" stopOpacity="0.9" />
          <stop offset="48%" stopColor="#EBB46B" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#EBB46B" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="ge-peak-rock" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#465A69" />
          <stop offset="100%" stopColor="#22303B" />
        </linearGradient>
        <linearGradient id="ge-slope-far" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#356850" />
          <stop offset="100%" stopColor="#1B392B" />
        </linearGradient>
        <linearGradient id="ge-slope-near" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#447D5C" />
          <stop offset="100%" stopColor="#193326" />
        </linearGradient>
      </defs>

      {showBg && (
        <g>
          <rect width="1200" height="420" fill="url(#ge-sky)" />

          {/* Alpine golden hour sunlight */}
          <circle cx="520" cy="146" r="164" fill="url(#ge-sun)" />
          <circle cx="520" cy="146" r="38" fill="#FFF3D1" opacity="0.88" />

          {/* Gentle alpine clouds */}
          <g className="qg-scene-anim qg-scene-cloud" fill="#EFF5F8" opacity="0.32">
            <ellipse cx="240" cy="108" rx="82" ry="18" />
            <ellipse cx="278" cy="96" rx="48" ry="14" />
            <ellipse cx="890" cy="116" rx="92" ry="20" />
          </g>

          {/* Majestic Caucasus Mountains (Kazbegi/Ushba inspired peaks) */}
          <polygon points="0,330 185,148 345,330" fill="url(#ge-peak-rock)" />
          <polygon points="210,330 430,86 675,330" fill="url(#ge-peak-rock)" />
          <polygon points="565,330 795,126 1040,330" fill="url(#ge-peak-rock)" />
          <polygon points="880,330 1090,152 1200,260 1200,330" fill="url(#ge-peak-rock)" />

          {/* Snow-capped Caucasus Glaciers catching warm light */}
          <polygon points="430,86 358,170 404,158 430,182 478,154 510,174" fill="#F2F7FA" opacity="0.92" />
          <polygon points="430,86 430,182 478,154 510,174" fill="#FFE6C2" opacity="0.52" />
          <polygon points="795,126 734,196 774,186 795,204 834,182 862,198" fill="#EAF2F7" opacity="0.88" />
          <polygon points="185,148 136,204 166,198 185,212 214,194 234,206" fill="#E3EDF5" opacity="0.82" />

          {/* Valley mist drifting quietly */}
          <rect y="228" width="1200" height="72" fill="#E8F0F2" opacity="0.08" />

          {/* Lush Green Mountain Slopes & Valleys */}
          <path d="M 0 304 Q 260 228 540 296 Q 820 222 1200 286 L 1200 420 L 0 420 Z" fill="url(#ge-slope-far)" />
          <path d="M 0 344 Q 320 282 650 338 Q 920 288 1200 334 L 1200 420 L 0 420 Z" fill="url(#ge-slope-near)" />

          {/* Winding Mountain Pass Road */}
          <path
            d="M 480 420 Q 520 368 418 344 Q 332 324 378 296 Q 408 278 360 264"
            fill="none"
            stroke="#CBB99B"
            strokeWidth="12"
            strokeLinecap="round"
            opacity="0.72"
          />
          <path
            d="M 480 420 Q 520 368 418 344 Q 332 324 378 296 Q 408 278 360 264"
            fill="none"
            stroke="#E7DAC1"
            strokeWidth="1.5"
            strokeDasharray="6 6"
            opacity="0.6"
          />

          {/* Georgian Mountain Village & Svanetian Watchtowers */}
          {drawSvanTower(642, 314, 72, 24, 'st-1')}
          {drawSvanTower(708, 304, 88, 28, 'st-2')}
          {drawSvanTower(776, 318, 66, 22, 'st-3')}
          {/* Stone village houses nestled between towers */}
          {[
            [608, 306, 26, 16],
            [668, 308, 30, 18],
            [738, 308, 28, 17],
          ].map(([x, y, w, h], i) => (
            <g key={`vh-${i}`}>
              <rect x={x} y={y} width={w} height={h} fill="#5C564F" />
              <polygon points={`${x - 3},${y} ${x + w / 2},${y - 8} ${x + w + 3},${y}`} fill="#2E363C" />
              <rect x={x + 6} y={y + 6} width="5" height="5" fill="#FFD98C" opacity="0.82" />
            </g>
          ))}
        </g>
      )}

      {showFg && (
        <g>
          {/* Tasteful rustic alpine stone/timber foreground ledge (right side) */}
          <path d="M 800 420 L 824 358 Q 1020 342 1200 356 L 1200 420 Z" fill="#2A2420" opacity="0.94" />
          <path d="M 824 358 Q 1020 342 1200 356" fill="none" stroke="#8F7558" strokeWidth="2.5" opacity="0.65" />

          {/* Subtle Traditional Georgian Geometric Ornament Band along bottom */}
          {!compact && (
            <g stroke="#E3BA71" strokeWidth="1.1" fill="none" opacity="0.28">
              <line x1="0" y1="406" x2="800" y2="406" />
              <line x1="0" y1="416" x2="800" y2="416" />
              {Array.from({ length: 24 }).map((_, i) => {
                const cx = 18 + i * 33;
                return (
                  <g key={`go-${i}`}>
                    <polygon points={`${cx},406 ${cx + 8},411 ${cx},416 ${cx - 8},411`} />
                    <circle cx={cx} cy={411} r="1.4" fill="#E3BA71" />
                  </g>
                );
              })}
            </g>
          )}

          {/* ILLUSTRATED GEORGIAN KHINKALI (Steaming pleated dumplings on rustic wooden plate) */}
          <g transform="translate(918, 362)">
            {/* Ceramic/wooden plate */}
            <ellipse cx="0" cy="18" rx="58" ry="13" fill="#B89B78" stroke="#5A422B" strokeWidth="1.5" />
            <ellipse cx="0" cy="15" rx="46" ry="9" fill="#DCC7AA" />

            {/* Delicate rising steam wisps */}
            <g stroke="#FFF8EB" strokeWidth="1.6" fill="none" strokeLinecap="round" opacity="0.48" className="qg-scene-anim qg-scene-steam">
              <path d="M -20 -18 Q -24 -30 -18 -40" />
              <path d="M 2 -24 Q -2 -36 4 -48" />
              <path d="M 24 -16 Q 28 -28 22 -38" />
            </g>

            {/* 3 distinct sculptural pleated Khinkali */}
            {[
              { x: -24, y: 10, s: 0.92 },
              { x: 24, y: 11, s: 0.9 },
              { x: 0, y: 15, s: 1.06 },
            ].map((kh, idx) => (
              <g key={`kh-${idx}`} transform={`translate(${kh.x}, ${kh.y}) scale(${kh.s})`}>
                {/* Plump pleated dough dome */}
                <path
                  d="M -20 2 C -22 -8 -11 -17 -5 -22 L -4 -28 Q 0 -31 4 -28 L 5 -22 C 11 -17 22 -8 20 2 C 18 8 -18 8 -20 2 Z"
                  fill="#F4E7CE"
                  stroke="#B89D72"
                  strokeWidth="1.1"
                />
                {/* Iconic Georgian twisted pleats (ნაოჭები) radiating from top knot */}
                <path
                  d="M -3 -22 C -8 -14 -12 -6 -13 4 M -1 -22 C -3 -13 -5 -4 -5 5 M 1 -22 C 3 -13 5 -4 5 5 M 3 -22 C 8 -14 12 -6 13 4"
                  fill="none"
                  stroke="#C4A576"
                  strokeWidth="1"
                />
                {/* Top dough button (კუჭი) */}
                <ellipse cx="0" cy="-27" rx="4.6" ry="3.2" fill="#E6D2AE" stroke="#B09062" strokeWidth="0.9" />
                {/* Subtle freshly cracked black pepper specks */}
                <circle cx="-6" cy="-4" r="0.8" fill="#473A2C" />
                <circle cx="5" cy="-2" r="0.9" fill="#473A2C" />
                <circle cx="0" cy="-8" r="0.7" fill="#473A2C" />
              </g>
            ))}
          </g>

          {/* ILLUSTRATED GEORGIAN MTSVADI (Skewered meat & onions grilling on traditional mangal) */}
          <g transform="translate(1078, 362)">
            {/* Subtle warm ember glow beneath grill */}
            <ellipse cx="0" cy="12" rx="52" ry="12" fill="#FF7733" opacity="0.28" className="qg-scene-anim qg-scene-glow" />
            {/* Rising savory smoke curl */}
            <g stroke="#E9EFF2" strokeWidth="2" fill="none" strokeLinecap="round" opacity="0.32" className="qg-scene-anim qg-scene-steam" style={{ animationDelay: '-1.8s' }}>
              <path d="M -18 -14 Q -12 -28 -20 -42" />
              <path d="M 14 -16 Q 22 -30 12 -44" />
            </g>

            {/* Traditional iron barbecue mangal box & legs */}
            <line x1="-38" y1="22" x2="-44" y2="48" stroke="#1E1C1A" strokeWidth="3.5" />
            <line x1="38" y1="22" x2="44" y2="48" stroke="#1E1C1A" strokeWidth="3.5" />
            <rect x="-48" y="2" width="96" height="22" rx="2" fill="#2A2623" stroke="#524B44" strokeWidth="1.2" />
            {/* Glowing charcoal embers visible inside top of grill */}
            <path d="M -42 3 Q -22 -2 0 3 Q 22 -1 42 3 Z" fill="#FF6B2B" opacity="0.88" />
            <circle cx="-18" cy="2" r="3" fill="#FFD166" />
            <circle cx="14" cy="2" r="3.4" fill="#FFBE4D" />

            {/* Two steel skewers (შამფური) with grilled mtsvadi cubes & onion rings */}
            {[
              { y: -6, rot: -4 },
              { y: -16, rot: 3 },
            ].map((sk, sIdx) => (
              <g key={`sk-${sIdx}`} transform={`translate(0, ${sk.y}) rotate(${sk.rot})`}>
                <line x1="-58" y1="0" x2="54" y2="0" stroke="#CBD5DF" strokeWidth="2" strokeLinecap="round" />
                <circle cx="-58" cy="0" r="3.5" fill="none" stroke="#CBD5DF" strokeWidth="1.6" />
                {[-30, -12, 8, 26].map((mx, mIdx) => (
                  <g key={`mt-${mIdx}`} transform={`translate(${mx}, 0)`}>
                    <rect x="-7.5" y="-5.5" width="15" height="11" rx="3" fill="#7D3B1E" stroke="#3D1A0B" strokeWidth="0.9" />
                    <path d="M -5 -3 L 3 -3" stroke="#B86235" strokeWidth="1.6" strokeLinecap="round" opacity="0.8" />
                    {mIdx < 3 && (
                      <rect x="8.2" y="-4" width="2.8" height="8" rx="1" fill="#F2E2E8" opacity="0.88" />
                    )}
                  </g>
                ))}
              </g>
            ))}
          </g>
        </g>
      )}
    </svg>
  );
}

/* ============================================================================
 * M. OBSIDIAN — Minimalist architectural monoliths, fine metallic bevels,
 *    subtle light shaft reflection.
 * ============================================================================ */
export function ObsidianScene({ layer }: SceneRenderProps) {
  const showBg = layer === 'bg' || layer === 'full';
  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="ob-sky" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#090A0D" />
          <stop offset="56%" stopColor="#12141A" />
          <stop offset="100%" stopColor="#191C24" />
        </linearGradient>
        <linearGradient id="ob-stone" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#262B35" />
          <stop offset="100%" stopColor="#0E1015" />
        </linearGradient>
        <linearGradient id="ob-beam" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>

      {showBg && (
        <g>
          <rect width="1200" height="420" fill="url(#ob-sky)" />
          {/* Diagonal refined light shaft */}
          <polygon points="540,0 780,0 440,420 180,420" fill="url(#ob-beam)" />

          {/* Architectural geometric monolith formations */}
          <polygon points="820,420 905,112 978,162 1040,420" fill="url(#ob-stone)" />
          <polygon points="905,112 978,162 946,420 905,420" fill="#1E222A" />
          <polygon points="955,420 1052,188 1168,266 1200,420" fill="url(#ob-stone)" opacity="0.92" />
          <polygon points="0,420 0,248 168,312 248,420" fill="url(#ob-stone)" opacity="0.72" />

          {/* Razor-fine brushed metallic edge lines */}
          <polyline points="820,420 905,112 978,162" fill="none" stroke="#B6C0CE" strokeWidth="1.2" opacity="0.48" />
          <polyline points="955,420 1052,188 1168,266" fill="none" stroke="#D2DAE6" strokeWidth="1" opacity="0.34" />
          <line x1="0" y1="248" x2="168" y2="312" stroke="#9AA6B8" strokeWidth="1" opacity="0.28" />
        </g>
      )}
    </svg>
  );
}

/* ============================================================================
 * N. VELVET DUSK — Purple & rose sunset, layered velvet mountains, soft clouds,
 *    glowing horizon, delicate botanical silhouettes.
 * ============================================================================ */
export function VelvetDuskScene({ layer }: SceneRenderProps) {
  const showBg = layer === 'bg' || layer === 'full';
  const showFg = layer === 'fg' || layer === 'full';
  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="vd-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#140D22" />
          <stop offset="48%" stopColor="#3B1F47" />
          <stop offset="82%" stopColor="#8A3E62" />
          <stop offset="100%" stopColor="#C96F7E" />
        </linearGradient>
        <radialGradient id="vd-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFD4C2" stopOpacity="0.88" />
          <stop offset="46%" stopColor="#E67A9A" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#8A3E62" stopOpacity="0" />
        </radialGradient>
      </defs>

      {showBg && (
        <g>
          <rect width="1200" height="420" fill="url(#vd-sky)" />
          <circle cx="610" cy="252" r="196" fill="url(#vd-glow)" />

          {/* Evening stars near zenith */}
          {[
            [140, 48], [320, 38], [520, 56], [760, 42], [940, 62], [1100, 36],
          ].map(([x, y], i) => (
            <circle key={`vds-${i}`} cx={x} cy={y} r="1.4" fill="#FFF0F4" opacity="0.72" />
          ))}

          {/* Soft atmospheric dusk clouds */}
          <g className="qg-scene-anim qg-scene-cloud" fill="#FFC4C8" opacity="0.24">
            <ellipse cx="320" cy="146" rx="92" ry="18" />
            <ellipse cx="890" cy="176" rx="112" ry="20" />
          </g>

          {/* Layered velvet mountain silhouettes */}
          <path d="M 0 326 Q 280 236 580 302 Q 860 226 1200 286 L 1200 420 L 0 420 Z" fill="#3B1E3F" opacity="0.78" />
          <path d="M 0 356 Q 340 294 690 348 Q 980 298 1200 338 L 1200 420 L 0 420 Z" fill="#21102B" />
        </g>
      )}

      {showFg && (
        <g stroke="#14091B" strokeWidth="2.4" fill="none" strokeLinecap="round">
          {/* Delicate twilight botanical stems */}
          <path d="M 1040 420 Q 1048 358 1020 318 M 1068 420 Q 1072 346 1096 312 M 1118 420 Q 1126 364 1148 334" />
          <circle cx="1020" cy="316" r="6" fill="#E88AA8" stroke="none" opacity="0.78" />
          <circle cx="1096" cy="310" r="7" fill="#F7B3BE" stroke="none" opacity="0.78" />
          <circle cx="1148" cy="332" r="5" fill="#D972A2" stroke="none" opacity="0.78" />
        </g>
      )}
    </svg>
  );
}
