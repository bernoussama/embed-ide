export function Pin({ pointing, speaking = false }: { pointing: boolean; speaking?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className="pin h-auto w-full overflow-visible text-lang-ino"
      viewBox="0 0 180 158"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <defs>
        <radialGradient id="pin-glove" cx=".33" cy=".32" r=".76">
          <stop stopColor="color-mix(in srgb,currentColor 65%,var(--color-white))" />
          <stop offset=".48" stopColor="currentColor" />
          <stop offset="1" stopColor="color-mix(in srgb,currentColor 48%,var(--color-black))" />
        </radialGradient>
        <g id="pin-cuff">
          <rect x="-7.5" y="-3.5" width="15" height="7" rx="3.5" fill="url(#pin-edge)" />
          <rect x="-7" y="-2.5" width="14" height="5" rx="2.5" fill="url(#pin-steel)" />
        </g>
        <linearGradient id="pin-steel" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-lang-config)" />
          <stop offset="0.25" stopColor="var(--color-white)" />
          <stop offset="0.5" stopColor="var(--color-lang-config)" />
          <stop offset="0.75" stopColor="var(--color-fg-dim)" />
          <stop offset="1" stopColor="var(--color-input)" />
        </linearGradient>
        <linearGradient id="pin-shell" x2=".5" y2="1">
          <stop offset="0" stopColor="color-mix(in srgb,currentColor 45%,var(--color-white))" />
          <stop offset="0.3333333333333333" stopColor="currentColor" />
          <stop
            offset="0.6666666666666666"
            stopColor="color-mix(in srgb,currentColor 88%,var(--color-black))"
          />
          <stop offset="1" stopColor="color-mix(in srgb,currentColor 59%,var(--color-black))" />
        </linearGradient>
        <linearGradient id="pin-edge" x2=".15" y2="1">
          <stop offset="0" stopColor="color-mix(in srgb,currentColor 85%,var(--color-white))" />
          <stop
            offset="0.3333333333333333"
            stopColor="color-mix(in srgb,currentColor 54%,var(--color-black))"
          />
          <stop
            offset="0.6666666666666666"
            stopColor="color-mix(in srgb,currentColor 31%,var(--color-black))"
          />
          <stop offset="1" stopColor="color-mix(in srgb,currentColor 16%,var(--color-black))" />
        </linearGradient>
        <linearGradient id="pin-glass" x2=".25" y2="1">
          <stop offset="0" stopColor="var(--color-input)" />
          <stop
            offset="0.3333333333333333"
            stopColor="color-mix(in srgb,currentColor 9%,var(--color-black))"
          />
          <stop offset="0.6666666666666666" stopColor="var(--color-black)" />
          <stop offset="1" stopColor="color-mix(in srgb,currentColor 15%,var(--color-black))" />
        </linearGradient>
        <radialGradient id="pin-bulb" cx=".33" cy=".27" r=".77">
          <stop offset="0" stopColor="var(--color-white)" />
          <stop
            offset="0.25"
            stopColor="color-mix(in srgb,var(--color-star) 65%,var(--color-white))"
          />
          <stop offset="0.5" stopColor="var(--color-star)" />
          <stop offset="0.75" stopColor="var(--color-lang-rust)" />
          <stop
            offset="1"
            stopColor="color-mix(in srgb,var(--color-lang-rust) 65%,var(--color-black))"
          />
        </radialGradient>
        <radialGradient id="pin-shade">
          <stop offset="0" stopColor="var(--color-black)" stopOpacity="0.85" />
          <stop offset="0.5" stopColor="var(--color-black)" stopOpacity="0.6" />
          <stop offset="1" stopColor="var(--color-black)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse className="pin-shadow" cx="90" cy="143" rx="62" ry="9" fill="url(#pin-shade)" />
      <g className="pin-body">
        <g fill="none">
          <path
            d="M75 105Q77 127 66 136M103 105Q102 126 114 137"
            stroke="color-mix(in srgb,var(--color-lang-config) 40%,var(--color-black))"
            strokeWidth="7"
          />
          <path
            d="M75 105Q77 127 66 136M103 105Q102 126 114 137"
            stroke="var(--color-lang-config)"
            strokeWidth="4"
            transform="translate(0 -1)"
          />
          <path
            d="M75 105Q77 127 66 136M103 105Q102 126 114 137"
            stroke="var(--color-white)"
            strokeOpacity=".55"
            strokeWidth="1.3"
            transform="translate(0 -2)"
          />
        </g>
        <g>
          <rect x="49" y="134" width="26" height="10" rx="5" fill="url(#pin-edge)" />
          <rect x="50" y="131" width="24" height="10" rx="5" fill="url(#pin-shell)" />
        </g>
        <g>
          <rect x="105" y="134" width="26" height="10" rx="5" fill="url(#pin-edge)" />
          <rect x="106" y="131" width="24" height="10" rx="5" fill="url(#pin-shell)" />
        </g>
        <g fill="none">
          <path
            d="M51 73C22 72 12 86 17 106M117 83C145 100 163 93 166 72"
            stroke="color-mix(in srgb,currentColor 40%,var(--color-black))"
            strokeWidth="7"
          />
          <path
            d="M51 73C22 72 12 86 17 106M117 83C145 100 163 93 166 72"
            stroke="currentColor"
            strokeWidth="4"
            transform="translate(0 -1)"
          />
          <path
            d="M51 73C22 72 12 86 17 106M117 83C145 100 163 93 166 72"
            stroke="var(--color-white)"
            strokeOpacity=".55"
            strokeWidth="1.3"
            transform="translate(0 -2)"
          />
        </g>
        <g transform="translate(166 72)">
          {pointing ? (
            <g className="pin-point">
              <path
                fill="url(#pin-glove)"
                stroke="url(#pin-edge)"
                strokeWidth=".8"
                d="M1 -6Q3 -11 10 -12L31 -12C37 -12 37 -5 31 -5L19 -4
                   Q24 -1 20 3Q22 7 17 9Q13 14 5 8L1 5Z"
              />
              <path
                d="M13 -4L19 -4M14 2L20 3M12 7L17 9"
                stroke="url(#pin-edge)"
                strokeWidth="1.5"
                opacity=".75"
              />
              <path d="M9 -9L30 -9" stroke="var(--color-white)" opacity=".55" strokeWidth="1.5" />
              <use href="#pin-cuff" transform="rotate(90)" />
            </g>
          ) : (
            <g className="pin-wave">
              <path
                fill="url(#pin-glove)"
                stroke="url(#pin-edge)"
                strokeWidth=".8"
                d="M-6 -2 C-11 -6 -10 -9 -15 -14 C-18 -18 -14 -21 -11 -19 L-7 -16
      L-10 -25 C-11 -30 -5 -31 -4 -27 L-2 -20
      L-1 -29 C0 -34 6 -33 6 -28 L5 -19
      L9 -25 C12 -29 17 -26 15 -21 L11 -11 Q10 -5 5 -2 Z"
              />
              <path
                d="M-7 -16 Q-2 -15 -2 -10M-2 -20L-2 -17M5 -19L4 -16"
                stroke="url(#pin-edge)"
                strokeWidth="1.3"
                opacity=".65"
              />
              <path
                d="M-8 -24Q-9 -27 -7 -27 M1 -25L2 -29 M-13 -17L-10 -14"
                stroke="var(--color-white)"
                opacity=".58"
                strokeWidth="1.5"
              />
              <use href="#pin-cuff" />
            </g>
          )}
        </g>
        <g transform="translate(17 106) rotate(-13)">
          <g className="pin-rest">
            <path
              fill="url(#pin-glove)"
              stroke="url(#pin-edge)"
              strokeWidth=".8"
              d="M-6 2 C-12 6 -12 13 -10 18 Q-9 22 -5 21 Q-2 25 2 22 Q7 23 8 17
      L8 14 Q13 14 12 10 Q11 6 5 2Z"
            />
            <path
              d="M-6 15 Q-7 18 -5 21 M1 16 Q0 20 2 22 M3 10 Q4 14 8 14"
              stroke="url(#pin-edge)"
              opacity=".72"
              strokeWidth="1.4"
            />
            <path
              d="M-8 12Q-8 8 -5 6M5 7L8 9"
              stroke="var(--color-white)"
              opacity=".54"
              strokeWidth="1.6"
            />
            <use href="#pin-cuff" />
          </g>
        </g>
        <path d="M86 39V19" stroke="var(--color-lang-config)" strokeWidth="5" />
        <circle cx="86" cy="17" r="9" fill="url(#pin-bulb)" />
        <circle
          className="pin-light"
          cx="86"
          cy="17"
          r="13"
          fill="var(--color-star)"
          opacity=".35"
        />
        <g transform="translate(0 9) skewY(-5)">
          <rect x="40" y="44" width="104" height="9" rx="3" fill="url(#pin-steel)" />
          <rect x="40" y="60" width="104" height="9" rx="3" fill="url(#pin-steel)" />
          <rect x="40" y="76" width="104" height="9" rx="3" fill="url(#pin-steel)" />
          <rect x="40" y="92" width="104" height="9" rx="3" fill="url(#pin-steel)" />
          <path
            d="M38 43Q38 26 54 26H107Q118 26 126 33L118 117H66L50 113Q38 110 38 98Z"
            fill="url(#pin-edge)"
          />
          <rect x="28" y="42" width="18" height="9" rx="3" fill="url(#pin-steel)" />
          <rect x="28" y="58" width="18" height="9" rx="3" fill="url(#pin-steel)" />
          <rect x="28" y="74" width="18" height="9" rx="3" fill="url(#pin-steel)" />
          <rect x="28" y="90" width="18" height="9" rx="3" fill="url(#pin-steel)" />
          <rect x="52" y="33" width="82" height="84" rx="14" fill="url(#pin-edge)" />
          <rect
            x="52"
            y="30"
            width="82"
            height="83"
            rx="14"
            fill="url(#pin-shell)"
            stroke="color-mix(in srgb,currentColor 60%,var(--color-white))"
            strokeWidth="1"
          />
          <rect
            x="59"
            y="39"
            width="68"
            height="62"
            rx="12"
            fill="url(#pin-glass)"
            stroke="color-mix(in srgb,currentColor 35%,var(--color-black))"
            strokeWidth="3"
          />
          <path d="M62 63V53Q62 42 74 42H114L62 68Z" fill="var(--color-white)" opacity=".1" />
          <circle
            cx="67"
            cy="107"
            r="3"
            fill="color-mix(in srgb,currentColor 32%,var(--color-black))"
          />
          <path d="M108 107h11" stroke="var(--color-lang-config)" strokeWidth="3" />
        </g>
        <g transform="translate(5 1) rotate(-5 90 70)">
          <g transform={pointing ? "translate(5 0)" : undefined}>
            <g className="pin-eyes">
              <g>
                <rect x="70" y="56" width="11" height="19" rx="5.5" fill="var(--color-lang-ino)" />
              </g>
              <g>
                <rect x="100" y="56" width="11" height="19" rx="5.5" fill="var(--color-lang-ino)" />
              </g>
            </g>
          </g>
          {speaking ? (
            <ellipse
              className="pin-mouth"
              cx="91"
              cy="85"
              rx="9"
              ry="6"
              fill="var(--color-white)"
            />
          ) : (
            <path stroke="var(--color-white)" strokeWidth="4" d="M81 82q9 12 19 0" />
          )}
        </g>
      </g>
    </svg>
  );
}
