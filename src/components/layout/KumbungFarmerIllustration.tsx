import { motion, useReducedMotion } from 'motion/react';

/**
 * Illustrated animated scene: Petani memanen & merawat jamur tiram di dalam kumbung bambu.
 * Pure compositor animations (transform + opacity) for 60fps smoothness.
 */
export function KumbungFarmerIllustration({ className = '' }: { className?: string }) {
  const prefersReduced = useReducedMotion();

  return (
    <div
      className={`relative w-full overflow-hidden rounded-2xl border border-white/15 bg-gradient-to-b from-[#174636] via-[#0F3528] to-[#09241B] shadow-inner ${className}`}
      aria-label="Animasi petani merawat dan memanen jamur tiram di dalam kumbung"
    >
      <svg
        viewBox="0 0 640 240"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-auto block select-none"
        role="img"
        aria-hidden="true"
      >
        <defs>
          {/* Warm sunlight streaming through kumbung slats */}
          <linearGradient id="kumbungSunbeam" x1="180" y1="0" x2="360" y2="230" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#F6D59A" stopOpacity="0.28" />
            <stop offset="65%" stopColor="#BB8A52" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#0C3B2E" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="kumbungFloor" x1="0" y1="196" x2="0" y2="240" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0E3427" />
            <stop offset="100%" stopColor="#071C15" />
          </linearGradient>
          <linearGradient id="bambooWood" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#8E673E" />
            <stop offset="100%" stopColor="#654729" />
          </linearGradient>
          <linearGradient id="baglogBody" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#C9B28E" />
            <stop offset="55%" stopColor="#DFCFAF" />
            <stop offset="100%" stopColor="#A98F6B" />
          </linearGradient>
          <linearGradient id="mushroomCap" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#DDE8DF" />
          </linearGradient>
        </defs>

        {/* Background Kumbung Interior Wall & Timber Frame */}
        <rect width="640" height="240" fill="#0B2D22" />
        {/* Vertical bamboo/wood wall slats */}
        {[40, 96, 152, 208, 264, 320, 376, 432, 488, 544, 600].map((x) => (
          <rect key={x} x={x} y="0" width="6" height="205" fill="#133D2E" opacity="0.65" />
        ))}
        {/* Pitched roof beams */}
        <path d="M0 44 L320 6 L640 44" stroke="#5D4227" strokeWidth="10" strokeLinecap="round" />
        <path d="M0 56 L320 18 L640 56" stroke="#7A5835" strokeWidth="4" strokeLinecap="round" opacity="0.7" />
        <rect x="314" y="10" width="12" height="190" fill="#5D4227" opacity="0.55" />

        {/* Ambient Kumbung Sunlight Beam */}
        <motion.polygon
          points="135,0 265,0 440,235 210,235"
          fill="url(#kumbungSunbeam)"
          animate={prefersReduced ? undefined : { opacity: [0.7, 1, 0.7] }}
          transition={{ duration: 5.5, repeat: Infinity, ease: 'easeInOut' }}
        />

        {/* Kumbung Floor */}
        <rect x="0" y="196" width="640" height="44" fill="url(#kumbungFloor)" />
        <line x1="0" y1="196" x2="640" y2="196" stroke="#2D5A47" strokeWidth="1.5" />

        {/* LEFT RACK: Tiered Bamboo Shelf with Baglogs & Blooming Oyster Mushrooms */}
        <g>
          {/* Vertical Bamboo Posts */}
          <rect x="28" y="48" width="9" height="154" rx="3" fill="url(#bambooWood)" />
          <rect x="195" y="48" width="9" height="154" rx="3" fill="url(#bambooWood)" />
          {/* 3 Horizontal Shelf Bars */}
          {[78, 126, 174].map((y) => (
            <rect key={y} x="22" y={y} width="188" height="7" rx="3" fill="url(#bambooWood)" />
          ))}

          {/* Baglogs Row 1 */}
          {[42, 76, 110, 144].map((bx, i) => (
            <g key={`l1-${i}`}>
              <rect x={bx} y="56" width="28" height="22" rx="6" fill="url(#baglogBody)" />
              <ellipse cx={bx + 26} cy="67" rx="4.5" ry="7.5" fill="#7D6242" />
              {/* Oyster Mushroom Cluster */}
              <motion.g
                style={{ originX: `${bx + 26}px`, originY: '67px' }}
                animate={prefersReduced ? undefined : { scale: [1, 1.05, 1] }}
                transition={{ duration: 3.8 + i * 0.4, repeat: Infinity, ease: 'easeInOut' }}
              >
                <ellipse cx={bx + 32} cy="64" rx="7" ry="4" fill="url(#mushroomCap)" />
                <ellipse cx={bx + 30} cy="70" rx="6" ry="3.5" fill="url(#mushroomCap)" />
                <ellipse cx={bx + 34} cy="68" rx="4.5" ry="3" fill="#EDF4EF" />
              </motion.g>
            </g>
          ))}

          {/* Baglogs Row 2 */}
          {[42, 76, 110, 144].map((bx, i) => (
            <g key={`l2-${i}`}>
              <rect x={bx} y="104" width="28" height="22" rx="6" fill="url(#baglogBody)" />
              <ellipse cx={bx + 26} cy="115" rx="4.5" ry="7.5" fill="#7D6242" />
              <motion.g
                style={{ originX: `${bx + 26}px`, originY: '115px' }}
                animate={prefersReduced ? undefined : { scale: [1, 1.06, 1] }}
                transition={{ duration: 4.2 + i * 0.3, repeat: Infinity, ease: 'easeInOut', delay: 0.4 }}
              >
                <ellipse cx={bx + 33} cy="112" rx="8" ry="4.5" fill="url(#mushroomCap)" />
                <ellipse cx={bx + 31} cy="118" rx="6.5" ry="3.8" fill="#EDF4EF" />
              </motion.g>
            </g>
          ))}

          {/* Baglogs Row 3 */}
          {[42, 76, 110, 144].map((bx, i) => (
            <g key={`l3-${i}`}>
              <rect x={bx} y="152" width="28" height="22" rx="6" fill="url(#baglogBody)" />
              <ellipse cx={bx + 26} cy="163" rx="4.5" ry="7.5" fill="#7D6242" />
              <ellipse cx={bx + 31} cy="160" rx="7" ry="4" fill="url(#mushroomCap)" />
              <ellipse cx={bx + 30} cy="165" rx="5.5" ry="3.2" fill="#EDF4EF" />
            </g>
          ))}
        </g>

        {/* RIGHT RACK: Tiered Bamboo Shelf with Baglogs & Mushrooms */}
        <g>
          <rect x="434" y="48" width="9" height="154" rx="3" fill="url(#bambooWood)" />
          <rect x="602" y="48" width="9" height="154" rx="3" fill="url(#bambooWood)" />
          {[78, 126, 174].map((y) => (
            <rect key={y} x="428" y={y} width="188" height="7" rx="3" fill="url(#bambooWood)" />
          ))}

          {/* Right Baglogs Rows */}
          {[456, 492, 528, 564].map((bx, i) => (
            <g key={`r1-${i}`}>
              <rect x={bx} y="56" width="28" height="22" rx="6" fill="url(#baglogBody)" />
              <ellipse cx={bx + 2} cy="67" rx="4.5" ry="7.5" fill="#7D6242" />
              <motion.g
                style={{ originX: `${bx}px`, originY: '67px' }}
                animate={prefersReduced ? undefined : { scale: [1, 1.05, 1] }}
                transition={{ duration: 4 + i * 0.35, repeat: Infinity, ease: 'easeInOut' }}
              >
                <ellipse cx={bx - 5} cy="64" rx="7.5" ry="4.2" fill="url(#mushroomCap)" />
                <ellipse cx={bx - 3} cy="70" rx="5.5" ry="3.4" fill="#EDF4EF" />
              </motion.g>
            </g>
          ))}

          {[456, 492, 528, 564].map((bx, i) => (
            <g key={`r2-${i}`}>
              <rect x={bx} y="104" width="28" height="22" rx="6" fill="url(#baglogBody)" />
              <ellipse cx={bx + 2} cy="115" rx="4.5" ry="7.5" fill="#7D6242" />
              <motion.g
                style={{ originX: `${bx}px`, originY: '115px' }}
                animate={prefersReduced ? undefined : { scale: [1, 1.06, 1] }}
                transition={{ duration: 3.6 + i * 0.4, repeat: Infinity, ease: 'easeInOut', delay: 0.6 }}
              >
                <ellipse cx={bx - 6} cy="112" rx="8" ry="4.5" fill="url(#mushroomCap)" />
                <ellipse cx={bx - 3} cy="118" rx="6" ry="3.5" fill="#EDF4EF" />
              </motion.g>
            </g>
          ))}

          {[456, 492, 528, 564].map((bx, i) => (
            <g key={`r3-${i}`}>
              <rect x={bx} y="152" width="28" height="22" rx="6" fill="url(#baglogBody)" />
              <ellipse cx={bx + 2} cy="163" rx="4.5" ry="7.5" fill="#7D6242" />
              <ellipse cx={bx - 4} cy="161" rx="7" ry="4" fill="url(#mushroomCap)" />
              <ellipse cx={bx - 2} cy="166" rx="5" ry="3" fill="#EDF4EF" />
            </g>
          ))}
        </g>

        {/* Subtle Wall Hygrometer Sensor Plaque */}
        <g transform="translate(292, 42)">
          <rect width="62" height="26" rx="7" fill="#09241B" stroke="#6D9773" strokeOpacity="0.6" strokeWidth="1.2" />
          <text x="31" y="12" textAnchor="middle" fill="#D7E6DC" fontSize="7.5" fontWeight="600" fontFamily="sans-serif">
            25.4°C
          </text>
          <text x="31" y="21.5" textAnchor="middle" fill="#8CD097" fontSize="7.5" fontWeight="600" fontFamily="sans-serif">
            RH 85%
          </text>
        </g>

        {/* Floor Harvest Basket beside farmer */}
        <g transform="translate(232, 174)">
          <path d="M4 8 H42 L37 26 H9 Z" fill="#9A6F40" stroke="#BB8A52" strokeWidth="1.5" />
          <line x1="6" y1="14" x2="40" y2="14" stroke="#6C4C2B" strokeWidth="1.5" />
          <line x1="8" y1="20" x2="38" y2="20" stroke="#6C4C2B" strokeWidth="1.5" />
          {/* Harvested mushrooms piled inside basket */}
          <ellipse cx="15" cy="7" rx="7" ry="4" fill="#FFFFFF" />
          <ellipse cx="24" cy="5.5" rx="8" ry="4.5" fill="#F2F7F3" />
          <ellipse cx="32" cy="7.5" rx="6.5" ry="3.8" fill="#FFFFFF" />
        </g>

        {/* ANIMATED FARMER INSIDE KUMBUNG (Tending & Harvesting Oyster Mushrooms) */}
        <motion.g
          transform="translate(310, 86)"
          animate={
            prefersReduced
              ? undefined
              : {
                  x: [310, 296, 304, 310],
                  y: [86, 84, 86, 86],
                }
          }
          transition={{ duration: 4.8, repeat: Infinity, ease: 'easeInOut' }}
        >
          {/* Shadow on floor */}
          <ellipse cx="22" cy="116" rx="22" ry="5" fill="#04120D" opacity="0.55" />

          {/* Boots & Legs */}
          <rect x="10" y="84" width="9" height="28" rx="4" fill="#1E3F31" />
          <rect x="25" y="84" width="9" height="28" rx="4" fill="#183428" />
          <rect x="7" y="106" width="13" height="8" rx="3.5" fill="#2A2118" />
          <rect x="24" y="106" width="13" height="8" rx="3.5" fill="#2A2118" />

          {/* Farmer Torso & Apron */}
          <motion.g
            style={{ originX: '22px', originY: '84px' }}
            animate={prefersReduced ? undefined : { rotate: [-2, -5, -1, -2] }}
            transition={{ duration: 4.8, repeat: Infinity, ease: 'easeInOut' }}
          >
            {/* Shirt */}
            <rect x="6" y="42" width="32" height="44" rx="10" fill="#6D9773" />
            {/* Apron */}
            <path d="M11 48 H33 L36 86 H8 Z" fill="#164A39" />
            <rect x="16" y="64" width="12" height="10" rx="2.5" fill="#BB8A52" opacity="0.85" />

            {/* Head & Neck */}
            <rect x="18" y="34" width="8" height="10" rx="3" fill="#E3B58F" />
            <circle cx="22" cy="24" r="11" fill="#E7BC96" />
            {/* Friendly eyes looking toward right/left rack */}
            <circle cx="18" cy="23.5" r="1.4" fill="#1C2C24" />
            <circle cx="25" cy="23.5" r="1.4" fill="#1C2C24" />
            <path d="M19 28 Q22 30.5 25 28" stroke="#8C583A" strokeWidth="1.3" strokeLinecap="round" fill="none" />

            {/* Traditional Woven Farm Hat (Caping) */}
            <path d="M2 18 L22 4 L42 18 Z" fill="#D5A668" stroke="#9B7039" strokeWidth="1.2" />
            <ellipse cx="22" cy="18" rx="21" ry="4" fill="#BB8A52" />

            {/* Left Arm reaching smoothly to harvest/inspect mushroom on rack */}
            <motion.g
              style={{ originX: '10px', originY: '48px' }}
              animate={prefersReduced ? undefined : { rotate: [12, 34, 8, 12] }}
              transition={{ duration: 4.8, repeat: Infinity, ease: 'easeInOut' }}
            >
              <path d="M10 48 L-14 40" stroke="#6D9773" strokeWidth="8" strokeLinecap="round" />
              <circle cx="-16" cy="39" r="4.2" fill="#E7BC96" />
              {/* Picked oyster mushroom held gently */}
              <motion.g
                animate={prefersReduced ? undefined : { opacity: [0.2, 1, 1, 0.2] }}
                transition={{ duration: 4.8, repeat: Infinity, ease: 'easeInOut' }}
              >
                <ellipse cx="-20" cy="36" rx="5.5" ry="3.2" fill="#FFFFFF" />
              </motion.g>
            </motion.g>

            {/* Right Arm holding misting sprayer */}
            <motion.g
              style={{ originX: '34px', originY: '48px' }}
              animate={prefersReduced ? undefined : { rotate: [-6, 8, -10, -6] }}
              transition={{ duration: 4.8, repeat: Infinity, ease: 'easeInOut' }}
            >
              <path d="M34 48 L52 56" stroke="#5A8361" strokeWidth="8" strokeLinecap="round" />
              <circle cx="53" cy="56" r="4" fill="#E7BC96" />
              {/* Mist Sprayer Bottle */}
              <rect x="52" y="55" width="9" height="14" rx="3" fill="#DCE5DE" />
              <path d="M54 55 L58 50 L64 51" stroke="#BB8A52" strokeWidth="2.5" strokeLinecap="round" />
            </motion.g>
          </motion.g>
        </motion.g>

        {/* Fine Misting & Humidity Particles Drifting Inside Kumbung */}
        {[
          { cx: 382, cy: 122, delay: 0 },
          { cx: 396, cy: 112, delay: 0.7 },
          { cx: 408, cy: 130, delay: 1.4 },
          { cx: 248, cy: 108, delay: 0.4 },
          { cx: 266, cy: 94, delay: 1.1 },
          { cx: 356, cy: 96, delay: 1.8 },
        ].map((p, idx) => (
          <motion.circle
            key={idx}
            cx={p.cx}
            cy={p.cy}
            r="2"
            fill="#CFE6D6"
            animate={
              prefersReduced
                ? { opacity: 0.35 }
                : {
                    y: [0, -14, -24],
                    x: [0, idx % 2 === 0 ? 6 : -6, 0],
                    opacity: [0, 0.75, 0],
                  }
            }
            transition={{
              duration: 3.4,
              repeat: Infinity,
              delay: p.delay,
              ease: 'easeOut',
            }}
          />
        ))}
      </svg>
    </div>
  );
}
