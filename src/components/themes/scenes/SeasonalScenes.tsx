import type { SceneRenderProps } from '../sceneTypes';

/* ============================================================================
 * A. CHRISTMAS EVE — Snowy night, moon, Santa Claus & sleigh with reindeer,
 *    snow-covered pine forest, cozy cabin glow, ornate hero Christmas tree,
 *    twinkling ornaments, garlands, and wrapped presents.
 * ============================================================================ */
export function ChristmasEveScene({ layer, compact }: SceneRenderProps) {
  const showBg = layer === 'bg' || layer === 'full';
  const showFg = layer === 'fg' || layer === 'full';
  return (
    <svg
      viewBox="0 0 1200 420"
      preserveAspectRatio="xMidYMax slice"
      className="h-full w-full"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="xmas-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#081421" />
          <stop offset="52%" stopColor="#0D2234" />
          <stop offset="100%" stopColor="#173847" />
        </linearGradient>
        <radialGradient id="xmas-moon-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFF8D8" stopOpacity="0.95" />
          <stop offset="28%" stopColor="#FCE7A2" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#FCE7A2" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="xmas-tree-glow" cx="50%" cy="52%" r="50%">
          <stop offset="0%" stopColor="#FFD270" stopOpacity="0.28" />
          <stop offset="55%" stopColor="#2CC48E" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#0D2234" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="xmas-snow-far" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2B4C62" />
          <stop offset="100%" stopColor="#162B3A" />
        </linearGradient>
        <linearGradient id="xmas-snow-mid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#B8D4E6" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#1B3242" />
        </linearGradient>
        <linearGradient id="xmas-snow-front" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#DCECF7" />
          <stop offset="55%" stopColor="#8BAEC4" />
          <stop offset="100%" stopColor="#1A2C3B" />
        </linearGradient>
        <linearGradient id="xmas-pine" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1B5B4A" />
          <stop offset="100%" stopColor="#0B2D26" />
        </linearGradient>
        <linearGradient id="xmas-pine-hero" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#26795E" />
          <stop offset="55%" stopColor="#15503F" />
          <stop offset="100%" stopColor="#0B2D25" />
        </linearGradient>
        <linearGradient id="xmas-trail" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#FCE7A2" stopOpacity="0" />
          <stop offset="100%" stopColor="#FFE6A8" stopOpacity="0.55" />
        </linearGradient>
      </defs>

      {showBg && (
        <g>
          <rect width="1200" height="420" fill="url(#xmas-sky)" />

          {/* Distant twinkling sky stars */}
          {[
            [90, 48, 1.4], [190, 82, 1.1], [290, 36, 1.6], [420, 74, 1.2],
            [560, 44, 1.4], [690, 92, 1.0], [770, 38, 1.5], [910, 62, 1.3],
            [1105, 52, 1.5], [1025, 118, 1.1], [340, 128, 1.0], [610, 118, 1.1],
            [150, 148, 0.9], [495, 28, 1.1], [840, 124, 1.0],
          ].map(([cx, cy, r], i) => (
            <circle
              key={`xs-${i}`}
              cx={cx}
              cy={cy}
              r={r}
              fill="#FFF8DE"
              opacity={0.75}
              className="qg-scene-anim qg-scene-twinkle"
              style={{ animationDelay: `${(i * 0.45) % 4}s` }}
            />
          ))}

          {/* Full illuminated Moon */}
          <circle cx="965" cy="96" r="108" fill="url(#xmas-moon-glow)" />
          <circle cx="965" cy="96" r="42" fill="#FFF6D6" />
          <circle cx="954" cy="86" r="8" fill="#EBDCA8" opacity="0.35" />
          <circle cx="978" cy="108" r="11" fill="#EBDCA8" opacity="0.28" />
          <circle cx="946" cy="112" r="5" fill="#EBDCA8" opacity="0.25" />

          {/* Santa Claus & Sleigh pulled by flying reindeer */}
          <g className="qg-scene-anim qg-scene-sleigh">
            {/* Stardust ribbon trail */}
            <path
              d="M 410 112 Q 520 128 608 106"
              fill="none"
              stroke="url(#xmas-trail)"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            <circle cx="520" cy="119" r="1.5" fill="#FFE6A8" opacity="0.65" />
            <circle cx="485" cy="122" r="1.1" fill="#FFE6A8" opacity="0.45" />
            <circle cx="556" cy="114" r="1.3" fill="#FFF4CC" opacity="0.7" />

            {/* Reins */}
            <path
              d="M 672 104 Q 716 108 758 98 M 672 104 Q 730 100 806 94"
              fill="none"
              stroke="#D8C294"
              strokeWidth="1.2"
              opacity="0.75"
            />

            {/* Sleigh runner & ornate body */}
            <g transform="translate(604, 88)">
              <path
                d="M 2 28 C 2 34 10 35 18 35 L 64 35 C 72 35 78 30 78 24 C 78 20 74 19 72 22"
                fill="none"
                stroke="#E5B85C"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <path
                d="M 16 28 L 16 35 M 58 28 L 58 35"
                stroke="#E5B85C"
                strokeWidth="2"
              />
              {/* Sleigh hull */}
              <path
                d="M 6 12 L 16 28 L 66 28 L 72 14 C 66 14 58 17 50 17 L 26 17 C 18 17 12 12 6 12 Z"
                fill="#B82B36"
                stroke="#E5B85C"
                strokeWidth="1.4"
              />
              {/* Gift sack */}
              <path d="M 15 14 Q 14 2 26 3 Q 33 4 32 16 Z" fill="#8C5230" />
              <path d="M 22 3 Q 25 0 28 3" fill="none" stroke="#E5B85C" strokeWidth="1.2" />
              {/* Santa silhouette seated */}
              <path d="M 38 17 C 37 8 43 4 50 7 C 54 9 54 14 54 17 Z" fill="#D1323E" />
              <circle cx="48" cy="3" r="4.5" fill="#F6D1B8" />
              {/* White beard */}
              <path d="M 45 4 Q 49 11 54 6 Q 51 12 45 7 Z" fill="#F6F8FA" />
              {/* Santa hat */}
              <path d="M 43 1 Q 47 -8 54 -3 Q 49 0 49 1 Z" fill="#D1323E" />
              <circle cx="54" cy="-3" r="1.8" fill="#FFFFFF" />
              <rect x="43" y="0" width="9" height="2" rx="1" fill="#FFFFFF" />
            </g>

            {/* Reindeer pair */}
            {[
              { x: 716, y: 84, lead: false },
              { x: 766, y: 78, lead: true },
            ].map((rd, idx) => (
              <g key={`rd-${idx}`} transform={`translate(${rd.x}, ${rd.y})`}>
                {/* Body */}
                <ellipse cx="18" cy="18" rx="13" ry="6" fill="#172432" />
                {/* Neck & head */}
                <path d="M 25 14 L 33 4 L 40 5 L 39 9 L 31 11 L 28 18 Z" fill="#172432" />
                {/* Antlers */}
                <path
                  d="M 32 4 L 29 -4 M 30 -1 L 25 -3 M 34 4 L 36 -5 M 35 -1 L 41 -3"
                  stroke="#E8D8B2"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />
                {/* Legs in leaping stride */}
                <path
                  d="M 10 21 L 2 30 M 14 22 L 9 32 M 23 22 L 32 30 M 27 20 L 38 25"
                  stroke="#172432"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                {/* Red nose on lead reindeer */}
                {rd.lead && (
                  <>
                    <circle cx="40.5" cy="7.5" r="4.5" fill="#FF5C6C" opacity="0.35" />
                    <circle cx="40.5" cy="7.5" r="1.7" fill="#FF5C6C" />
                  </>
                )}
              </g>
            ))}
          </g>

          {/* Far mountain ridges */}
          <path
            d="M 0 320 L 140 220 L 290 295 L 480 205 L 660 288 L 860 198 L 1060 280 L 1200 225 L 1200 420 L 0 420 Z"
            fill="url(#xmas-snow-far)"
          />
          {/* Soft snow caps on mountain ridges */}
          <path
            d="M 140 220 L 185 245 L 158 242 L 140 250 L 118 242 L 104 248 Z M 480 205 L 530 236 L 496 232 L 478 242 L 456 230 L 434 238 Z M 860 198 L 914 230 L 882 228 L 860 238 L 832 226 L 812 232 Z"
            fill="#C9E2F2"
            opacity="0.45"
          />

          {/* Mid snowy slope */}
          <path
            d="M 0 335 Q 240 286 520 328 Q 820 278 1200 322 L 1200 420 L 0 420 Z"
            fill="url(#xmas-snow-mid)"
            opacity="0.62"
          />

          {/* Cozy distant alpine cabin with warm glowing windows */}
          {!compact && (
            <g transform="translate(650, 294)">
              <rect x="0" y="14" width="44" height="24" fill="#2A1F1B" rx="1" />
              <path d="M -6 16 L 22 -4 L 50 16 Z" fill="#1C2D3A" />
              <path d="M -6 16 Q 22 -7 50 16 L 45 18 Q 22 0 -1 18 Z" fill="#E3F0FA" />
              <rect x="33" y="0" width="5" height="10" fill="#2A1F1B" />
              {/* Warm chimney smoke */}
              <path
                d="M 35 -2 Q 39 -12 34 -20 Q 38 -28 43 -34"
                fill="none"
                stroke="#D4E8F5"
                strokeWidth="2.5"
                opacity="0.32"
                strokeLinecap="round"
                className="qg-scene-anim qg-scene-steam"
              />
              {/* Glowing amber windows */}
              <rect x="8" y="21" width="9" height="9" fill="#FFCF70" rx="1" />
              <rect x="27" y="21" width="9" height="9" fill="#FFCF70" rx="1" />
              <rect x="4" y="17" width="17" height="17" fill="#FFCF70" opacity="0.16" rx="4" />
            </g>
          )}

          {/* Flanking snow-covered pine forest silhouettes */}
          {[
            { x: 42, y: 318, s: 0.95 },
            { x: 108, y: 326, s: 1.15 },
            { x: 196, y: 320, s: 0.85 },
            { x: 268, y: 332, s: 0.7 },
            { x: 785, y: 322, s: 0.82 },
            { x: 842, y: 328, s: 0.98 },
            { x: 1138, y: 320, s: 1.05 },
          ].map((tree, idx) => (
            <g key={`xp-${idx}`} transform={`translate(${tree.x}, ${tree.y}) scale(${tree.s})`}>
              <rect x="-4" y="12" width="8" height="22" fill="#2A1D18" />
              <polygon points="0,-68 -24,-22 24,-22" fill="url(#xmas-pine)" />
              <polygon points="0,-46 -32,0 32,0" fill="url(#xmas-pine)" />
              <polygon points="0,-24 -38,22 38,22" fill="url(#xmas-pine)" />
              {/* Snow caps */}
              <path d="M 0,-68 L -11,-46 Q 0,-41 11,-46 Z" fill="#E3F2FC" opacity="0.88" />
              <path d="M -14,-28 L -28,-6 Q 0,2 28,-6 L 14,-28 Q 0,-22 -14,-28 Z" fill="#DCECF8" opacity="0.78" />
              <path d="M -20,-4 L -34,16 Q 0,24 34,16 L 20,-4 Q 0,2 -20,-4 Z" fill="#D5E7F5" opacity="0.68" />
            </g>
          ))}
        </g>
      )}

      {showFg && (
        <g>
          {/* Foreground rolling snowbank */}
          <path
            d="M 0 368 Q 280 342 620 370 Q 940 338 1200 362 L 1200 420 L 0 420 Z"
            fill="url(#xmas-snow-front)"
          />

          {/* Soft golden tree halo */}
          <circle cx="998" cy="274" r="148" fill="url(#xmas-tree-glow)" />

          {/* HERO CHRISTMAS TREE (Right Foreground — unmistakable focal illustration) */}
          <g transform="translate(998, 356)">
            {/* Shadow on snow */}
            <ellipse cx="0" cy="18" rx="82" ry="12" fill="#132636" opacity="0.45" />
            {/* Trunk */}
            <rect x="-13" y="-12" width="26" height="32" fill="#47281C" rx="2" />

            {/* 5 lush layered boughs */}
            <polygon points="0,-206 -38,-146 38,-146" fill="url(#xmas-pine-hero)" />
            <polygon points="0,-168 -56,-98 56,-98" fill="url(#xmas-pine-hero)" />
            <polygon points="0,-128 -70,-54 70,-54" fill="url(#xmas-pine-hero)" />
            <polygon points="0,-86 -84,-12 84,-12" fill="url(#xmas-pine-hero)" />

            {/* Snow dusting on branch tips */}
            <path
              d="M -38,-146 Q -20,-141 0,-145 Q 20,-141 38,-146 L 26,-156 Q 0,-150 -26,-156 Z"
              fill="#E8F4FC"
              opacity="0.38"
            />
            <path
              d="M -56,-98 Q -28,-90 0,-96 Q 28,-90 56,-98 L 42,-110 Q 0,-102 -42,-110 Z"
              fill="#E8F4FC"
              opacity="0.32"
            />
            <path
              d="M -70,-54 Q -35,-46 0,-52 Q 35,-46 70,-54 L 54,-66 Q 0,-58 -54,-66 Z"
              fill="#E8F4FC"
              opacity="0.28"
            />

            {/* Golden garland ribbons */}
            <path
              d="M -26,-150 Q 2,-136 28,-154 M -46,-106 Q 0,-84 48,-108 M -60,-62 Q 4,-38 62,-62 M -72,-20 Q 0,4 72,-22"
              fill="none"
              stroke="#F0C76B"
              strokeWidth="2.4"
              strokeLinecap="round"
              opacity="0.88"
            />

            {/* Twinkling ornaments & fairy lights */}
            {[
              [-14, -158, 4.5, '#FF5C6C'],
              [14, -152, 4.2, '#FFE07A'],
              [-28, -118, 5, '#7AE7FF'],
              [0, -112, 4.8, '#FF5C6C'],
              [28, -116, 4.6, '#FFE07A'],
              [-46, -74, 5.4, '#FFE07A'],
              [-18, -68, 5.2, '#FF5C6C'],
              [18, -72, 5.2, '#C89BFF'],
              [48, -76, 5.0, '#7AE7FF'],
              [-62, -28, 5.8, '#FF5C6C'],
              [-32, -24, 5.5, '#FFE07A'],
              [0, -26, 6.0, '#7AE7FF'],
              [32, -24, 5.6, '#FF5C6C'],
              [62, -30, 5.4, '#FFE07A'],
            ].map(([cx, cy, r, color], idx) => (
              <g
                key={`xo-${idx}`}
                className="qg-scene-anim qg-scene-twinkle"
                style={{ animationDelay: `${(idx * 0.28) % 3.2}s` }}
              >
                <circle cx={cx as number} cy={cy as number} r={(r as number) * 2.1} fill={color as string} opacity="0.28" />
                <circle cx={cx as number} cy={cy as number} r={r as number} fill={color as string} />
                <circle cx={(cx as number) - 1.3} cy={(cy as number) - 1.4} r="1.4" fill="#FFFFFF" opacity="0.8" />
              </g>
            ))}

            {/* Glowing Bethlehem star topper */}
            <g className="qg-scene-anim qg-scene-twinkle">
              <circle cx="0" cy="-214" r="24" fill="#FFE285" opacity="0.34" />
              <polygon
                points="0,-232 4.8,-219 18,-219 7.5,-211 11.2,-198 0,-206 -11.2,-198 -7.5,-211 -18,-219 -4.8,-219"
                fill="#FFE591"
                stroke="#FFF6D1"
                strokeWidth="1"
              />
            </g>

            {/* Wrapped Christmas Presents */}
            <g transform="translate(-58, -4)">
              <rect x="0" y="6" width="32" height="24" rx="2" fill="#C43846" />
              <rect x="13" y="6" width="6" height="24" fill="#F2CA6B" />
              <rect x="0" y="15" width="32" height="5" fill="#F2CA6B" />
              <path d="M 16 6 C 8 -2 8 6 16 6 C 24 -2 24 6 16 6" fill="#F2CA6B" />
            </g>
            <g transform="translate(-22, 4)">
              <rect x="0" y="4" width="26" height="22" rx="2" fill="#2A6FA8" />
              <rect x="10.5" y="4" width="5" height="22" fill="#F7E5B4" />
              <rect x="0" y="12.5" width="26" height="4.5" fill="#F7E5B4" />
            </g>
            <g transform="translate(18, -2)">
              <rect x="0" y="6" width="34" height="24" rx="2" fill="#277D60" />
              <rect x="14.5" y="6" width="5" height="24" fill="#E84E5C" />
              <rect x="0" y="15" width="34" height="5" fill="#E84E5C" />
              <path d="M 17 6 C 9 -1 9 6 17 6 C 25 -1 25 6 17 6" fill="#E84E5C" />
            </g>
            <g transform="translate(56, 8)">
              <rect x="0" y="2" width="22" height="18" rx="2" fill="#DFAA44" />
              <rect x="9" y="2" width="4" height="18" fill="#B82B36" />
            </g>
          </g>

          {/* Subtle warm decorative string lights along upper-left edge */}
          {!compact && (
            <g opacity="0.82">
              <path
                d="M 0 18 Q 160 54 340 20 Q 480 42 560 0"
                fill="none"
                stroke="#2D4A5E"
                strokeWidth="1.4"
              />
              {[
                [46, 28, '#FFE07A'],
                [108, 36, '#FF6878'],
                [172, 37, '#7EE7FF'],
                [238, 32, '#FFE07A'],
                [302, 24, '#4AE0A8'],
                [370, 22, '#FF6878'],
                [438, 25, '#FFE07A'],
                [506, 15, '#7EE7FF'],
              ].map(([cx, cy, c], i) => (
                <g
                  key={`xl-${i}`}
                  className="qg-scene-anim qg-scene-twinkle"
                  style={{ animationDelay: `${(i * 0.35) % 3}s` }}
                >
                  <circle cx={cx as number} cy={cy as number} r="10" fill={c as string} opacity="0.24" />
                  <circle cx={cx as number} cy={cy as number} r="3" fill={c as string} />
                </g>
              ))}
            </g>
          )}
        </g>
      )}
    </svg>
  );
}

/* ============================================================================
 * B. NEW YEAR CELEBRATION — Midnight skyline, grand illuminated clock tower
 *    approaching midnight, multi-layered fireworks bursts, golden confetti.
 * ============================================================================ */
export function NewYearScene({ layer, compact }: SceneRenderProps) {
  const showBg = layer === 'bg' || layer === 'full';
  const showFg = layer === 'fg' || layer === 'full';

  const renderFirework = (cx: number, cy: number, r: number, color: string, delay: string, key: string) => {
    const rays = 14;
    return (
      <g key={key} transform={`translate(${cx}, ${cy})`} className="qg-scene-anim qg-scene-firework" style={{ animationDelay: delay }}>
        <circle r={r * 1.15} fill={color} opacity="0.12" />
        {Array.from({ length: rays }).map((_, i) => {
          const angle = (Math.PI * 2 * i) / rays;
          const x1 = Math.cos(angle) * (r * 0.24);
          const y1 = Math.sin(angle) * (r * 0.24);
          const x2 = Math.cos(angle) * r;
          const y2 = Math.sin(angle) * r;
          const x3 = Math.cos(angle) * (r * 0.68);
          const y3 = Math.sin(angle) * (r * 0.68);
          return (
            <g key={i}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={compact ? 1.8 : 2.1} strokeLinecap="round" opacity="0.92" />
              <circle cx={x2} cy={y2} r={compact ? 1.8 : 2.3} fill="#FFFDF2" />
              <circle cx={x3} cy={y3} r={1.2} fill={color} opacity="0.7" />
            </g>
          );
        })}
        <circle r="3.6" fill="#FFFFFF" opacity="0.95" />
      </g>
    );
  };

  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="ny-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#090713" />
          <stop offset="56%" stopColor="#1A1230" />
          <stop offset="100%" stopColor="#2F1F3E" />
        </linearGradient>
        <linearGradient id="ny-horizon" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#F5C466" stopOpacity="0" />
          <stop offset="100%" stopColor="#F5C466" stopOpacity="0.22" />
        </linearGradient>
        <radialGradient id="ny-clock-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFE79E" stopOpacity="0.95" />
          <stop offset="60%" stopColor="#E6B24E" stopOpacity="0.25" />
          <stop offset="100%" stopColor="#E6B24E" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="ny-water" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#161026" />
          <stop offset="100%" stopColor="#090612" />
        </linearGradient>
      </defs>

      {showBg && (
        <g>
          <rect width="1200" height="420" fill="url(#ny-sky)" />
          <rect y="200" width="1200" height="160" fill="url(#ny-horizon)" />

          {/* Night stars */}
          {[
            [110, 50], [260, 34], [430, 82], [580, 40], [720, 64],
            [890, 42], [1040, 88], [1135, 36], [190, 118], [510, 128],
          ].map(([x, y], i) => (
            <circle key={`nys-${i}`} cx={x} cy={y} r="1.3" fill="#FFF3CC" opacity="0.72" />
          ))}

          {/* Celebratory Fireworks Bursts */}
          {renderFirework(240, 118, 66, '#FFD26A', '0s', 'fw-1')}
          {renderFirework(470, 92, 50, '#E8DCFF', '-1.4s', 'fw-2')}
          {renderFirework(775, 110, 74, '#F5B84B', '-2.3s', 'fw-3')}
          {renderFirework(1055, 134, 54, '#8EC5FF', '-0.7s', 'fw-4')}
          {!compact && renderFirework(625, 148, 38, '#FF9B9B', '-3.1s', 'fw-5')}

          {/* Distant City Skyline Silhouette */}
          <path
            d="M0,360 L0,275 L46,275 L46,240 L84,240 L84,290 L118,290 L118,210 L166,210 L166,265 L208,265 L208,235 L254,235 L254,280 L300,280 L300,190 L338,190 L338,242 L386,242 L386,268 L442,268 L442,226 L496,226 L496,282 L552,282 L552,216 L608,216 L608,270 L664,270 L664,240 L718,240 L718,284 L772,284 L772,202 L818,202 L818,255 L862,255 L862,226 L912,226 L912,272 L1068,272 L1068,215 L1118,215 L1118,258 L1164,258 L1164,234 L1200,234 L1200,360 Z"
            fill="#120C22"
          />

          {/* Lit skyscraper windows */}
          {[
            [128, 224], [142, 224], [128, 240], [142, 240], [128, 256], [150, 256],
            [308, 206], [322, 206], [308, 222], [322, 222], [308, 238], [322, 254],
            [562, 232], [576, 232], [590, 232], [562, 248], [590, 248],
            [784, 218], [798, 218], [784, 234], [798, 234], [784, 250],
            [1078, 230], [1092, 230], [1104, 230], [1078, 246], [1092, 246],
            [218, 248], [234, 248], [454, 240], [472, 240], [676, 254], [692, 254],
            [874, 240], [890, 240],
          ].map(([x, y], i) => (
            <rect
              key={`nyw-${i}`}
              x={x}
              y={y}
              width="6"
              height="9"
              rx="1"
              fill={i % 3 === 0 ? '#FFE291' : i % 3 === 1 ? '#D8E3FF' : '#F5B84B'}
              opacity="0.72"
            />
          ))}

          {/* Reflective foreground bay water */}
          <rect y="356" width="1200" height="64" fill="url(#ny-water)" />
          {[
            [240, 368, 92, '#FFD26A'],
            [470, 376, 68, '#CFC2FF'],
            [775, 370, 108, '#F5B84B'],
            [970, 382, 130, '#FFE499'],
          ].map(([cx, y, w, c], i) => (
            <rect
              key={`nyr-${i}`}
              x={(cx as number) - (w as number) / 2}
              y={y as number}
              width={w as number}
              height="3"
              rx="2"
              fill={c as string}
              opacity="0.22"
            />
          ))}
        </g>
      )}

      {showFg && (
        <g>
          {/* Grand Midnight Clock Tower (Hero Focal Element on Right) */}
          <g transform="translate(975, 362)">
            {/* Tower spire & silhouette */}
            <polygon points="0,-244 -16,-194 16,-194" fill="#1F1634" stroke="#F0C76B" strokeWidth="1.2" />
            <line x1="0" y1="-262" x2="0" y2="-244" stroke="#F5CF74" strokeWidth="2" />
            <circle cx="0" cy="-264" r="3" fill="#FFF0BC" />
            <rect x="-42" y="-194" width="84" height="194" fill="#1A122C" stroke="#D4A64A" strokeWidth="1" strokeOpacity="0.4" />
            <rect x="-50" y="-198" width="100" height="8" rx="2" fill="#2A1E44" />
            <rect x="-48" y="-102" width="96" height="6" rx="1" fill="#2A1E44" />

            {/* Illuminated clock face */}
            <circle cx="0" cy="-148" r="56" fill="url(#ny-clock-glow)" />
            <circle cx="0" cy="-148" r="32" fill="#FFF5DA" stroke="#E8B955" strokeWidth="4" />
            <circle cx="0" cy="-148" r="27" fill="none" stroke="#6E4E1B" strokeWidth="0.9" opacity="0.55" />
            {/* 12 clock ticks */}
            {Array.from({ length: 12 }).map((_, i) => {
              const a = (Math.PI * 2 * i) / 12 - Math.PI / 2;
              return (
                <line
                  key={`ct-${i}`}
                  x1={Math.cos(a) * 21}
                  y1={-148 + Math.sin(a) * 21}
                  x2={Math.cos(a) * 26}
                  y2={-148 + Math.sin(a) * 26}
                  stroke="#3A2910"
                  strokeWidth={i % 3 === 0 ? 2.4 : 1.2}
                />
              );
            })}
            {/* Hour hand almost at 12, minute hand ticking to midnight */}
            <line x1="0" y1="-148" x2="-3" y2="-165" stroke="#24180A" strokeWidth="3" strokeLinecap="round" />
            <g transform="translate(0, -148)">
              <g className="qg-scene-anim qg-scene-clock">
                <line x1="0" y1="2" x2="0" y2="-22" stroke="#9B2F3B" strokeWidth="1.9" strokeLinecap="round" />
              </g>
              <circle r="2.8" fill="#24180A" />
            </g>
            {/* Glowing gothic tower windows */}
            <rect x="-24" y="-76" width="12" height="28" rx="6" fill="#FFD97D" opacity="0.6" />
            <rect x="12" y="-76" width="12" height="28" rx="6" fill="#FFD97D" opacity="0.6" />
          </g>

          {/* Subtle golden & silver confetti accents */}
          {[
            [118, 178, '#FFD26A', 22], [182, 232, '#E4DBFF', -18], [342, 168, '#FFD26A', 40],
            [528, 198, '#FFE9A8', -35], [688, 178, '#B6CEFF', 16], [858, 192, '#FFD26A', -24],
            [1112, 240, '#FFE9A8', 32],
          ].map(([x, y, c, rot], i) => (
            <rect
              key={`nyc-${i}`}
              x={x as number}
              y={y as number}
              width="7"
              height="3"
              rx="1"
              fill={c as string}
              opacity="0.78"
              transform={`rotate(${rot} ${x} ${y})`}
              className="qg-scene-anim qg-scene-float"
              style={{ animationDelay: `${(i * 0.5) % 3}s` }}
            />
          ))}
        </g>
      )}
    </svg>
  );
}

/* ============================================================================
 * C. WINTER FROST — Alpine snow peaks, frozen pines, snowman, frost crystals.
 * ============================================================================ */
export function WinterFrostScene({ layer }: SceneRenderProps) {
  const showBg = layer === 'bg' || layer === 'full';
  const showFg = layer === 'fg' || layer === 'full';

  const drawSnowflake = (cx: number, cy: number, s: number, key: string) => (
    <g key={key} transform={`translate(${cx}, ${cy})`} stroke="#CBEBFF" strokeWidth="1.2" strokeLinecap="round" opacity="0.58">
      {[0, 60, 120].map((deg) => (
        <g key={deg} transform={`rotate(${deg})`}>
          <line x1={-s} y1="0" x2={s} y2="0" />
          <line x1={-s * 0.65} y1="0" x2={-s * 0.9} y2={-s * 0.3} />
          <line x1={-s * 0.65} y1="0" x2={-s * 0.9} y2={s * 0.3} />
          <line x1={s * 0.65} y1="0" x2={s * 0.9} y2={-s * 0.3} />
          <line x1={s * 0.65} y1="0" x2={s * 0.9} y2={s * 0.3} />
        </g>
      ))}
    </g>
  );

  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="wf-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0C1726" />
          <stop offset="56%" stopColor="#1B3249" />
          <stop offset="100%" stopColor="#3B607B" />
        </linearGradient>
        <linearGradient id="wf-peak-light" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#E4F4FF" />
          <stop offset="100%" stopColor="#77A7C7" />
        </linearGradient>
        <linearGradient id="wf-peak-dark" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#466F8E" />
          <stop offset="100%" stopColor="#1A2F44" />
        </linearGradient>
        <linearGradient id="wf-ground" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#E2F2FC" />
          <stop offset="50%" stopColor="#97BDD6" />
          <stop offset="100%" stopColor="#284259" />
        </linearGradient>
      </defs>

      {showBg && (
        <g>
          <rect width="1200" height="420" fill="url(#wf-sky)" />
          {/* Glacial moon glow */}
          <circle cx="300" cy="108" r="102" fill="#B8E7FF" opacity="0.16" />
          <circle cx="300" cy="108" r="34" fill="#E8F7FF" opacity="0.86" />

          {/* Towering faceted Alpine Mountain Peaks */}
          <polygon points="80,360 280,142 465,360" fill="url(#wf-peak-dark)" />
          <polygon points="280,142 280,360 465,360" fill="url(#wf-peak-light)" opacity="0.32" />
          <polygon points="340,360 580,96 815,360" fill="url(#wf-peak-dark)" />
          <polygon points="580,96 580,360 815,360" fill="url(#wf-peak-light)" opacity="0.48" />
          <polygon points="690,360 945,134 1200,360" fill="url(#wf-peak-dark)" />
          <polygon points="945,134 945,360 1200,360" fill="url(#wf-peak-light)" opacity="0.38" />
          {/* Crisp snow crests */}
          <polygon points="580,96 520,164 558,154 580,176 616,150 644,168" fill="#F0F9FF" opacity="0.88" />
          <polygon points="945,134 892,190 924,182 945,202 978,178 1002,192" fill="#E5F5FF" opacity="0.82" />
          <polygon points="280,142 232,196 262,188 280,204 312,186 330,196" fill="#E2F3FF" opacity="0.78" />

          {/* Frozen pine trees */}
          {[
            [92, 336, 0.9], [156, 342, 1.1], [230, 338, 0.8],
            [820, 336, 0.88], [1110, 332, 1.08], [1165, 340, 0.82],
          ].map(([x, y, s], i) => (
            <g key={`wfp-${i}`} transform={`translate(${x}, ${y}) scale(${s})`}>
              <polygon points="0,-78 -24,-28 24,-28" fill="#2A4C66" />
              <polygon points="0,-52 -32,-2 32,-2" fill="#214059" />
              <polygon points="0,-28 -38,24 38,24" fill="#1B3449" />
              <path d="M 0,-78 L -11,-54 Q 0,-48 11,-54 Z" fill="#EAF6FF" opacity="0.9" />
              <path d="M -14,-34 L -28,-10 Q 0,-2 28,-10 L 14,-34 Z" fill="#D8EEFC" opacity="0.72" />
            </g>
          ))}
        </g>
      )}

      {showFg && (
        <g>
          <path d="M 0 364 Q 340 330 680 362 Q 960 334 1200 356 L 1200 420 L 0 420 Z" fill="url(#wf-ground)" />

          {/* Charming Snowman on right */}
          <g transform="translate(970, 358)">
            <ellipse cx="0" cy="18" rx="34" ry="7" fill="#183247" opacity="0.35" />
            {/* Twig arms */}
            <path d="M -18 -26 L -44 -42 M -35 -37 L -42 -49 M 18 -26 L 42 -44 M 34 -37 L 44 -40" stroke="#4D3729" strokeWidth="2.8" strokeLinecap="round" />
            {/* Snowballs */}
            <circle cx="0" cy="-2" r="24" fill="#F0F8FF" stroke="#B6D7EC" strokeWidth="1.2" />
            <circle cx="0" cy="-34" r="18" fill="#F4FAFF" stroke="#B6D7EC" strokeWidth="1.1" />
            <circle cx="0" cy="-60" r="13" fill="#F8FCFF" stroke="#B6D7EC" strokeWidth="1" />
            {/* Buttons */}
            <circle cx="0" cy="-40" r="2.2" fill="#1F3242" />
            <circle cx="0" cy="-30" r="2.2" fill="#1F3242" />
            <circle cx="0" cy="-10" r="2.2" fill="#1F3242" />
            {/* Scarf */}
            <path d="M -14 -48 Q 0 -42 14 -48 L 15 -42 Q 0 -36 -15 -42 Z" fill="#3B82C4" />
            <path d="M 6 -42 L 10 -22 L 17 -24 L 12 -44 Z" fill="#5CA3E0" />
            {/* Face & Carrot nose */}
            <circle cx="-4.5" cy="-63" r="1.7" fill="#1B2A38" />
            <circle cx="4.5" cy="-63" r="1.7" fill="#1B2A38" />
            <polygon points="0,-60 14,-56 0,-55" fill="#F08B3C" />
            {/* Top Hat */}
            <rect x="-16" y="-73" width="32" height="4" rx="2" fill="#1D2B3A" />
            <rect x="-10" y="-92" width="20" height="20" rx="2" fill="#1D2B3A" />
            <rect x="-10" y="-79" width="20" height="4" fill="#5CA3E0" />
          </g>

          {/* Geometric frost crystals decorating top corners */}
          {drawSnowflake(92, 68, 22, 'sf-1')}
          {drawSnowflake(150, 114, 13, 'sf-2')}
          {drawSnowflake(1105, 76, 26, 'sf-3')}
          {drawSnowflake(1048, 128, 14, 'sf-4')}
        </g>
      )}
    </svg>
  );
}

/* ============================================================================
 * D. AUTUMN EMBER — Warm low sun, golden mountain forest, large autumn oaks,
 *    seasonal pumpkins.
 * ============================================================================ */
export function AutumnEmberScene({ layer }: SceneRenderProps) {
  const showBg = layer === 'bg' || layer === 'full';
  const showFg = layer === 'fg' || layer === 'full';
  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="au-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1B1312" />
          <stop offset="48%" stopColor="#422219" />
          <stop offset="100%" stopColor="#8C4828" />
        </linearGradient>
        <radialGradient id="au-sun" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFF0C2" stopOpacity="0.95" />
          <stop offset="32%" stopColor="#F5A452" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#F5A452" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="au-hill-far" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#5C2D20" />
          <stop offset="100%" stopColor="#26130F" />
        </linearGradient>
        <linearGradient id="au-hill-near" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#3B1E14" />
          <stop offset="100%" stopColor="#180E0C" />
        </linearGradient>
      </defs>

      {showBg && (
        <g>
          <rect width="1200" height="420" fill="url(#au-sky)" />
          {/* Warm low sunlight */}
          <circle cx="620" cy="215" r="168" fill="url(#au-sun)" />
          <circle cx="620" cy="215" r="54" fill="#FFE0A3" opacity="0.88" />
          {/* Layered sunlit autumn ridges */}
          <path d="M 0 296 Q 260 220 560 278 Q 860 212 1200 264 L 1200 420 L 0 420 Z" fill="url(#au-hill-far)" />
          <path d="M 0 330 Q 340 282 720 326 Q 980 284 1200 318 L 1200 420 L 0 420 Z" fill="url(#au-hill-near)" />
        </g>
      )}

      {showFg && (
        <g>
          {/* Large sculptural autumn oak tree (right) */}
          <g transform="translate(1015, 368)">
            <path d="M -14 26 L -8 -70 L -42 -120 M 12 26 L 8 -70 L 42 -126 M 0 -70 L 0 -132" stroke="#2D1A13" strokeWidth="14" strokeLinecap="round" fill="none" />
            <circle cx="-54" cy="-126" r="52" fill="#B84428" />
            <circle cx="52" cy="-134" r="50" fill="#D9712E" />
            <circle cx="0" cy="-174" r="64" fill="#E89A3C" />
            <circle cx="-30" cy="-152" r="46" fill="#C9522B" />
            <circle cx="34" cy="-158" r="44" fill="#F2B84E" opacity="0.88" />
            <circle cx="8" cy="-196" r="36" fill="#F5C45D" opacity="0.85" />
          </g>

          {/* Secondary warm tree (left edge) */}
          <g transform="translate(110, 380)">
            <path d="M -10 24 L -4 -66 L 26 -110 M -4 -66 L -32 -114" stroke="#2A1711" strokeWidth="11" strokeLinecap="round" fill="none" />
            <circle cx="-28" cy="-126" r="44" fill="#B53E2A" />
            <circle cx="28" cy="-120" r="42" fill="#E38A34" />
            <circle cx="0" cy="-158" r="52" fill="#CF5B2C" />
          </g>

          {/* Foreground warm ridge */}
          <path d="M 0 382 Q 360 358 760 384 Q 1000 356 1200 374 L 1200 420 L 0 420 Z" fill="#1F120E" />

          {/* Seasonal Pumpkins nestled cleanly on right ledge */}
          <g transform="translate(916, 376)">
            <ellipse cx="0" cy="0" rx="22" ry="15" fill="#D96B27" />
            <ellipse cx="-10" cy="0" rx="11" ry="14" fill="#E87B2E" />
            <ellipse cx="10" cy="0" rx="11" ry="14" fill="#C75C20" />
            <ellipse cx="0" cy="0" rx="9" ry="15" fill="#F08C3A" />
            <path d="M -2 -14 Q 0 -22 6 -21" fill="none" stroke="#4D5E2A" strokeWidth="3.5" strokeLinecap="round" />
          </g>
          <g transform="translate(954, 382) scale(0.76)">
            <ellipse cx="0" cy="0" rx="22" ry="15" fill="#CC5F22" />
            <ellipse cx="0" cy="0" rx="9" ry="15" fill="#EB8232" />
            <path d="M -2 -14 Q 0 -22 5 -22" fill="none" stroke="#4D5E2A" strokeWidth="3.5" strokeLinecap="round" />
          </g>
        </g>
      )}
    </svg>
  );
}

/* ============================================================================
 * E. HALLOWEEN NIGHT — Huge atmospheric full moon, haunted castle on rocky hill,
 *    flying bats, floating wispy ghosts, twisted bare trees, jack-o'-lanterns,
 *    delicate corner spiderwebs.
 * ============================================================================ */
export function HalloweenNightScene({ layer, compact }: SceneRenderProps) {
  const showBg = layer === 'bg' || layer === 'full';
  const showFg = layer === 'fg' || layer === 'full';

  const drawBat = (x: number, y: number, s: number, delay: string, key: string) => (
    <g key={key} transform={`translate(${x}, ${y}) scale(${s})`} className="qg-scene-anim qg-scene-bat" style={{ animationDelay: delay }}>
      <path
        d="M 0 0 C -8 -8 -18 -10 -28 -2 C -22 0 -17 4 -15 9 C -10 4 -5 4 -2 6 L 0 2 L 2 6 C 5 4 10 4 15 9 C 17 4 22 0 28 -2 C 18 -10 8 -8 0 0 Z"
        fill="#120B1B"
      />
    </g>
  );

  const drawJackOLantern = (x: number, y: number, s: number, key: string) => (
    <g key={key} transform={`translate(${x}, ${y}) scale(${s})`}>
      <ellipse cx="0" cy="0" rx="24" ry="17" fill="#D9621C" />
      <ellipse cx="-11" cy="0" rx="12" ry="16" fill="#EB7324" />
      <ellipse cx="11" cy="0" rx="12" ry="16" fill="#C45318" />
      <ellipse cx="0" cy="0" rx="10" ry="17" fill="#F27E29" />
      <path d="M -2 -16 Q 0 -24 6 -23" fill="none" stroke="#364A22" strokeWidth="3.5" strokeLinecap="round" />
      {/* Glowing carved face */}
      <g className="qg-scene-anim qg-scene-glow">
        <polygon points="-10,-6 -4,-6 -7,-1" fill="#FFE675" />
        <polygon points="4,-6 10,-6 7,-1" fill="#FFE675" />
        <path d="M -12 4 L -7 9 L -3 6 L 0 10 L 3 6 L 7 9 L 12 4 Q 0 14 -12 4 Z" fill="#FFD95E" />
      </g>
    </g>
  );

  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="hw-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0E0817" />
          <stop offset="56%" stopColor="#231238" />
          <stop offset="100%" stopColor="#42224F" />
        </linearGradient>
        <radialGradient id="hw-moon-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFEAC2" stopOpacity="0.96" />
          <stop offset="40%" stopColor="#F5A65B" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#F5A65B" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="hw-fog" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#8F6EC2" stopOpacity="0" />
          <stop offset="100%" stopColor="#7C5AA8" stopOpacity="0.28" />
        </linearGradient>
      </defs>

      {showBg && (
        <g>
          <rect width="1200" height="420" fill="url(#hw-sky)" />

          {/* Large Atmospheric Full Moon */}
          <circle cx="885" cy="134" r="158" fill="url(#hw-moon-halo)" />
          <circle cx="885" cy="134" r="76" fill="#FFF0C8" />
          <circle cx="858" cy="112" r="14" fill="#E6CFA0" opacity="0.38" />
          <circle cx="912" cy="148" r="18" fill="#E6CFA0" opacity="0.32" />
          <circle cx="874" cy="168" r="10" fill="#E6CFA0" opacity="0.28" />

          {/* Flying bats across the moon */}
          {drawBat(812, 108, 0.85, '0s', 'bat-1')}
          {drawBat(926, 86, 0.72, '-1.5s', 'bat-2')}
          {drawBat(740, 142, 0.65, '-2.8s', 'bat-3')}
          {drawBat(1015, 118, 0.9, '-0.8s', 'bat-4')}

          {/* Floating wispy ghosts */}
          <g transform="translate(260, 232)" className="qg-scene-anim qg-scene-ghost" opacity="0.62">
            <path d="M -16 14 L -16 -6 C -16 -24 16 -24 16 -6 L 16 14 L 9 9 L 0 16 L -9 9 Z" fill="#EDE8F8" />
            <circle cx="-5" cy="-6" r="2.2" fill="#231238" />
            <circle cx="5" cy="-6" r="2.2" fill="#231238" />
          </g>
          {!compact && (
            <g transform="translate(650, 250) scale(0.75)" className="qg-scene-anim qg-scene-ghost" style={{ animationDelay: '-2s' }} opacity="0.48">
              <path d="M -16 14 L -16 -6 C -16 -24 16 -24 16 -6 L 16 14 L 9 9 L 0 16 L -9 9 Z" fill="#EDE8F8" />
              <circle cx="-5" cy="-6" r="2.2" fill="#231238" />
              <circle cx="5" cy="-6" r="2.2" fill="#231238" />
            </g>
          )}

          {/* Mist layer */}
          <rect y="260" width="1200" height="120" fill="url(#hw-fog)" />

          {/* Haunted Hill & Castle Silhouette */}
          <path d="M 0 365 Q 240 318 520 356 Q 820 264 1200 342 L 1200 420 L 0 420 Z" fill="#130B1D" />

          {/* Detailed Haunted Manor/Castle on hilltop */}
          <g transform="translate(955, 294)">
            <rect x="-56" y="-58" width="112" height="78" fill="#10091A" />
            {/* Side spire towers */}
            <rect x="-74" y="-92" width="26" height="112" fill="#10091A" />
            <polygon points="-78,-92 -61,-134 -44,-92" fill="#10091A" />
            <rect x="48" y="-102" width="28" height="122" fill="#10091A" />
            <polygon points="44,-102 62,-148 80,-102" fill="#10091A" />
            {/* Central peaked gable & turret */}
            <polygon points="-28,-58 0,-116 28,-58" fill="#10091A" />
            <polygon points="-14,-112 0,-152 14,-112" fill="#10091A" />
            {/* Glowing amber manor windows */}
            <g className="qg-scene-anim qg-scene-glow">
              <rect x="-65" y="-76" width="8" height="15" rx="4" fill="#FFA94D" />
              <rect x="57" y="-84" width="9" height="16" rx="4" fill="#FFA94D" />
              <rect x="-38" y="-36" width="11" height="18" rx="2" fill="#FF9436" />
              <rect x="27" y="-36" width="11" height="18" rx="2" fill="#FF9436" />
              <rect x="-8" y="-82" width="16" height="22" rx="8" fill="#FFBE66" />
              <rect x="-12" y="-18" width="24" height="36" rx="12" fill="#592D14" />
            </g>
          </g>
        </g>
      )}

      {showFg && (
        <g>
          {/* Twisted bare tree (left) */}
          <path
            d="M 118 408 Q 124 332 108 264 Q 98 220 72 192 M 108 264 Q 140 232 172 214 M 118 320 Q 158 292 184 268 M 114 316 Q 76 284 46 270"
            fill="none"
            stroke="#140A1E"
            strokeWidth="12"
            strokeLinecap="round"
          />
          <path
            d="M 72 192 Q 52 178 44 162 M 172 214 Q 190 194 202 182"
            fill="none"
            stroke="#140A1E"
            strokeWidth="4"
            strokeLinecap="round"
          />

          {/* Glowing Jack-o'-lanterns */}
          {drawJackOLantern(845, 378, 1.0, 'jp-1')}
          {drawJackOLantern(892, 384, 0.78, 'jp-2')}
          {drawJackOLantern(154, 386, 0.85, 'jp-3')}

          {/* Delicate Spiderweb in top-left corner */}
          <g stroke="#C8B6E2" strokeWidth="0.9" opacity="0.34" fill="none">
            <line x1="0" y1="0" x2="112" y2="0" />
            <line x1="0" y1="0" x2="96" y2="48" />
            <line x1="0" y1="0" x2="64" y2="86" />
            <line x1="0" y1="0" x2="22" y2="108" />
            <path d="M 32 0 Q 28 18 14 28 Q 8 34 0 34" />
            <path d="M 64 0 Q 54 34 32 54 Q 18 66 0 68" />
            <path d="M 96 0 Q 82 52 50 82 Q 26 98 0 100" />
          </g>
        </g>
      )}
    </svg>
  );
}

/* ============================================================================
 * F. SPRING BLOSSOM — Soft sunlight & clouds, green meadow hills, flowering
 *    cherry trees, blossoms, butterflies, wildflowers, birds.
 * ============================================================================ */
export function SpringBlossomScene({ layer }: SceneRenderProps) {
  const showBg = layer === 'bg' || layer === 'full';
  const showFg = layer === 'fg' || layer === 'full';
  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="sp-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1A2C2A" />
          <stop offset="52%" stopColor="#2C4A43" />
          <stop offset="100%" stopColor="#4F705D" />
        </linearGradient>
        <radialGradient id="sp-sun" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFF5CF" stopOpacity="0.88" />
          <stop offset="45%" stopColor="#FAD29B" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#FAD29B" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="sp-hill-far" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#4F8A64" />
          <stop offset="100%" stopColor="#234733" />
        </linearGradient>
        <linearGradient id="sp-hill-near" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#5AA36E" />
          <stop offset="100%" stopColor="#1D3D2B" />
        </linearGradient>
      </defs>

      {showBg && (
        <g>
          <rect width="1200" height="420" fill="url(#sp-sky)" />
          <circle cx="880" cy="128" r="145" fill="url(#sp-sun)" />
          <circle cx="880" cy="128" r="42" fill="#FFF3CC" opacity="0.84" />

          {/* Soft clouds */}
          <g className="qg-scene-anim qg-scene-cloud" fill="#F7EBF2" opacity="0.26">
            <ellipse cx="260" cy="108" rx="74" ry="18" />
            <ellipse cx="290" cy="96" rx="46" ry="16" />
            <ellipse cx="640" cy="136" rx="68" ry="16" />
            <ellipse cx="668" cy="126" rx="38" ry="14" />
          </g>

          {/* Small distant birds */}
          <g stroke="#FCEBF2" strokeWidth="1.8" fill="none" strokeLinecap="round" opacity="0.7">
            <path d="M 480 96 Q 488 88 496 96 Q 504 88 512 96" />
            <path d="M 526 118 Q 532 112 538 118 Q 544 112 550 118" />
            <path d="M 442 126 Q 447 121 452 126 Q 457 121 462 126" />
          </g>

          {/* Rolling green hills */}
          <path d="M 0 318 Q 300 240 620 306 Q 920 242 1200 296 L 1200 420 L 0 420 Z" fill="url(#sp-hill-far)" />
          <path d="M 0 356 Q 360 300 720 350 Q 1000 304 1200 342 L 1200 420 L 0 420 Z" fill="url(#sp-hill-near)" />
        </g>
      )}

      {showFg && (
        <g>
          {/* Flowering Cherry Blossom Tree (right) */}
          <g transform="translate(1035, 368)">
            <path d="M -12 30 L -4 -84 L -48 -134 M -4 -84 L 40 -128" stroke="#3F2D27" strokeWidth="12" strokeLinecap="round" fill="none" />
            <circle cx="-46" cy="-136" r="46" fill="#F29EBC" />
            <circle cx="44" cy="-132" r="44" fill="#F7B7CF" />
            <circle cx="0" cy="-174" r="56" fill="#FAD0E0" />
            <circle cx="-22" cy="-148" r="38" fill="#E880AA" opacity="0.82" />
            <circle cx="24" cy="-152" r="34" fill="#FFE6F0" opacity="0.72" />
          </g>

          {/* Delicate top-left cherry blossom branch */}
          <path d="M 0 44 Q 90 66 196 42 Q 252 32 300 58" fill="none" stroke="#472E28" strokeWidth="5.5" strokeLinecap="round" />
          {[
            [62, 54, 11], [116, 56, 13], [168, 46, 12], [224, 42, 10], [268, 48, 12], [296, 56, 9],
          ].map(([x, y, r], i) => (
            <circle key={`spb-${i}`} cx={x} cy={y} r={r} fill={i % 2 === 0 ? '#FFB8D2' : '#FFE0EC'} opacity="0.92" />
          ))}

          {/* Colorful spring wildflowers */}
          {[
            [86, 384, '#FFD166'], [118, 388, '#FF8FB8'], [148, 382, '#A5F0D2'],
            [890, 386, '#FF8FB8'], [924, 390, '#FFD166'], [952, 382, '#FFFFFF'],
          ].map(([x, y, c], i) => (
            <g key={`spf-${i}`} transform={`translate(${x}, ${y})`}>
              <line x1="0" y1="0" x2="0" y2="20" stroke="#2B6B42" strokeWidth="2" />
              <circle cx="0" cy="0" r="6" fill={c as string} />
              <circle cx="0" cy="0" r="2.2" fill="#E89D3C" />
            </g>
          ))}

          {/* Animated Butterflies */}
          {[
            [355, 224, '#FFD166', '0s'],
            [745, 206, '#FF9EC4', '-1.6s'],
          ].map(([x, y, c, delay], i) => (
            <g
              key={`bf-${i}`}
              transform={`translate(${x}, ${y})`}
              className="qg-scene-anim qg-scene-butterfly"
              style={{ animationDelay: delay as string }}
            >
              <ellipse cx="-6" cy="-2" rx="7" ry="4.5" fill={c as string} transform="rotate(-24)" />
              <ellipse cx="6" cy="-2" rx="7" ry="4.5" fill={c as string} transform="rotate(24)" />
              <ellipse cx="-4" cy="4" rx="4.5" ry="3" fill={c as string} opacity="0.82" />
              <ellipse cx="4" cy="4" rx="4.5" ry="3" fill={c as string} opacity="0.82" />
              <line x1="0" y1="-5" x2="0" y2="6" stroke="#2B1E1A" strokeWidth="1.2" />
            </g>
          ))}
        </g>
      )}
    </svg>
  );
}

/* ============================================================================
 * G. SUMMER COAST — Warm horizon sun, layered animated waves, sandy beach,
 *    distant islands, curved palm trees, white sailboat, water reflections.
 * ============================================================================ */
export function SummerCoastScene({ layer }: SceneRenderProps) {
  const showBg = layer === 'bg' || layer === 'full';
  const showFg = layer === 'fg' || layer === 'full';
  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="sc-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0C2132" />
          <stop offset="56%" stopColor="#1A4660" />
          <stop offset="100%" stopColor="#E0945E" />
        </linearGradient>
        <radialGradient id="sc-sun" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFF5CC" stopOpacity="0.96" />
          <stop offset="40%" stopColor="#FFC16E" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#FFC16E" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="sc-ocean" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1B6D8A" />
          <stop offset="60%" stopColor="#104966" />
          <stop offset="100%" stopColor="#0A2B3F" />
        </linearGradient>
        <linearGradient id="sc-sand" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#E8C28B" />
          <stop offset="100%" stopColor="#9B6E3E" />
        </linearGradient>
      </defs>

      {showBg && (
        <g>
          <rect width="1200" height="420" fill="url(#sc-sky)" />

          {/* Warm Horizon Sun */}
          <circle cx="620" cy="236" r="145" fill="url(#sc-sun)" />
          <circle cx="620" cy="236" r="52" fill="#FFE8A3" />

          {/* Soft clouds */}
          <g className="qg-scene-anim qg-scene-cloud" fill="#FFEBD6" opacity="0.24">
            <ellipse cx="220" cy="96" rx="84" ry="18" />
            <ellipse cx="262" cy="84" rx="46" ry="14" />
            <ellipse cx="960" cy="112" rx="90" ry="20" />
          </g>

          {/* Distant islands */}
          <path d="M 110 248 Q 190 198 286 248 Z" fill="#184158" />
          <path d="M 880 248 Q 970 206 1080 248 Z" fill="#184158" opacity="0.82" />

          {/* Expansive Ocean */}
          <rect y="246" width="1200" height="174" fill="url(#sc-ocean)" />

          {/* Shimmering sun reflection across water */}
          {[
            [620, 260, 118], [620, 274, 152], [620, 290, 186], [620, 308, 140], [620, 326, 98],
          ].map(([cx, y, w], i) => (
            <rect key={`scr-${i}`} x={cx - w / 2} y={y} width={w} height="4" rx="2" fill="#FFE8A3" opacity={0.42 - i * 0.06} />
          ))}

          {/* Gentle layered animated ocean waves */}
          <path
            d="M -60 288 Q 120 274 300 288 T 660 288 T 1020 288 T 1320 288 L 1320 420 L -60 420 Z"
            fill="#1E7B9C"
            opacity="0.52"
            className="qg-scene-anim qg-scene-wave"
          />
          <path
            d="M -60 324 Q 140 310 340 324 T 740 324 T 1140 324 T 1380 324 L 1380 420 L -60 420 Z"
            fill="#2894B2"
            opacity="0.48"
            className="qg-scene-anim qg-scene-wave"
            style={{ animationDelay: '-3.5s' }}
          />

          {/* White sailboat */}
          <g transform="translate(360, 250)" className="qg-scene-anim qg-scene-boat">
            <path d="M -26 10 L 28 10 L 18 22 L -16 22 Z" fill="#F5F3EE" />
            <line x1="0" y1="10" x2="0" y2="-38" stroke="#3D2E26" strokeWidth="2.4" />
            <polygon points="0,-36 0,6 24,6" fill="#FFFFFF" />
            <polygon points="-2,-28 -2,6 -20,6" fill="#FFE8C2" opacity="0.9" />
          </g>
        </g>
      )}

      {showFg && (
        <g>
          {/* Sandy Beach curve */}
          <path d="M 0 356 Q 380 330 780 374 Q 1020 398 1200 348 L 1200 420 L 0 420 Z" fill="url(#sc-sand)" />
          <path d="M 0 356 Q 380 330 780 374 Q 1020 398 1200 348" fill="none" stroke="#E8F9FF" strokeWidth="4" opacity="0.65" />

          {/* Graceful Palm Tree (right) */}
          <g transform="translate(1055, 376)">
            <path d="M 0 28 Q -18 -72 -62 -174" fill="none" stroke="#5A3924" strokeWidth="14" strokeLinecap="round" />
            <g transform="translate(-62, -174)" fill="#1D664A">
              <path d="M 0 0 Q -56 -28 -96 14 Q -46 -6 0 4 Z" />
              <path d="M 0 0 Q -36 -56 -10 -78 Q -14 -32 0 0 Z" />
              <path d="M 0 0 Q 34 -56 82 -34 Q 32 -28 0 0 Z" />
              <path d="M 0 0 Q 62 -16 96 28 Q 42 -2 0 4 Z" />
              <path d="M 0 0 Q -48 14 -68 58 Q -28 16 0 6 Z" />
            </g>
          </g>
        </g>
      )}
    </svg>
  );
}
