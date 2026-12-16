import { useId } from "react";

const gold = "#edce8e";
const jade = "#8ec7ac";

// Repeat fine strokes in a single path to keep the engraving light on mobile.
function repeat(n: number, draw: (i: number) => string) {
  return Array.from({ length: n }, (_, i) => draw(i)).join("");
}

const lights = [
  [46, 222],
  [97, 119],
  [156, 173],
  [194, 67],
  [233, 139],
  [365, 170],
  [411, 109],
  [482, 82],
  [507, 169],
  [558, 136],
  [596, 228],
] as const;

export function RiyadhSkyline() {
  const prefix = useId();
  const id = (name: string) => prefix + name;
  const ref = (name: string) => `#${id(name)}`;
  const paint = (name: string) => `url(${ref(name)})`;

  return (
    <svg
      viewBox="0 0 640 500"
      width="640"
      height="500"
      className="block h-auto w-full"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={id("sky")} cx=".5" cy=".5" r=".49">
          <stop stopColor="#7cbe96" stopOpacity=".48" />
          <stop offset=".55" stopColor="#45947d" stopOpacity=".32" />
          <stop offset="1" stopColor="#45947d" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={id("halo")}>
          <stop stopColor="#ffe8a3" stopOpacity=".84" />
          <stop offset=".2" stopColor={gold} stopOpacity=".37" />
          <stop offset="1" stopColor={gold} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={id("orb")} cx=".28" cy=".23" r=".84">
          <stop stopColor="#fff3be" />
          <stop offset=".37" stopColor={gold} />
          <stop offset=".69" stopColor="#b58a46" />
          <stop offset="1" stopColor="#324b39" />
        </radialGradient>
        <linearGradient id={id("glass")}>
          <stop stopColor="#134b41" />
          <stop offset=".16" stopColor="#35806e" />
          <stop offset=".22" stopColor="#266456" />
          <stop offset=".8" stopColor="#073e35" />
          <stop offset="1" stopColor="#17604e" />
        </linearGradient>
        <linearGradient id={id("clay")}>
          <stop stopColor="#947e48" />
          <stop offset=".38" stopColor="#5e6340" />
          <stop offset=".8" stopColor="#214537" />
          <stop offset="1" stopColor="#12382e" />
        </linearGradient>
        <linearGradient id={id("mist")} x1="0" x2="0" y2="1">
          <stop stopColor="#649d80" />
          <stop offset="1" stopColor="#0c4a3d" />
        </linearGradient>
        <linearGradient id={id("shade")} x1="0" x2="0" y2="1">
          <stop stopColor="#0b302a" />
          <stop offset="1" stopColor="#04362c" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={id("edges")}>
          <stop stopColor="white" stopOpacity="0" />
          <stop offset=".16" stopColor="white" />
          <stop offset=".84" stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <mask id={id("fade")}>
          <rect width="640" height="500" fill={paint("edges")} />
        </mask>
        <pattern
          id={id("windows")}
          width="7"
          height="6"
          patternUnits="userSpaceOnUse"
        >
          <path d="M1 1h3" stroke={jade} strokeOpacity=".5" />
          <path d="M0 3.5h7" stroke="#031f1a" strokeWidth=".6" />
        </pattern>
        <pattern
          id={id("hatch")}
          width="4"
          height="4"
          patternUnits="userSpaceOnUse"
        >
          <path d="M-1 1l2-2M0 4l4-4M3 5l2-2" stroke={gold} strokeWidth=".5" />
        </pattern>
        <pattern
          id={id("grid")}
          width="5"
          height="4.5"
          patternUnits="userSpaceOnUse"
          patternTransform="skewY(-4)"
        >
          <path d="M0 0h5M0 0v4.5" stroke={jade} strokeWidth=".9" />
        </pattern>
        <path
          id={id("crown")}
          fillRule="evenodd"
          clipRule="evenodd"
          d="M253 86L343 80Q351 208 352 374H244Q245 210 253 86ZM260 94C280 212 312 210 337 89Z"
        />
        <path id={id("pif")} d="M390 325l8-151 26-48 24 42 7 166Z" />
        <pattern
          id={id("lattice")}
          width="14"
          height="26"
          patternUnits="userSpaceOnUse"
        >
          <path d="M0 0l14 26M0 26L14 0" stroke={jade} strokeWidth=".75" />
        </pattern>
        <g id={id("beacon")}>
          <circle r="14" fill={paint("halo")} />
          <circle r="5.5" stroke={gold} strokeOpacity=".55" strokeWidth=".7" />
          <circle r="2.2" fill="#ffeab6" />
        </g>
        <path
          id={id("star")}
          d="M0-6L1-1L5 0L1 1L0 6L-1 1L-5 0L-1-1Z"
          fill="#ffebba"
        />
        <path
          id={id("far")}
          d="M0 378V317h25v-17h9v4h21v-25h7v-6h7v12h22v-20h21v12h14v-39h19v15h17v41h31v-27h18v-23h16v-37h8v-9h5v9h6v47h21v21h12v-46h9v-19h23v62h15v-8h32v-63l10-11 14 22v39h25v-16h19v14h39v-32h11v-11h4v9h10v33h24v-22l10-7 10 6v58h12v-25h18v-18h8v15h8v23h30v-32h10v25h27v103Z"
        />
        <path
          id={id("blocks")}
          d="M0 395V341h26v-18h26v-19h6v-11h8v-9h17v47h15v-12h14v-30h18v57h39v-14h13v-17h18v-45h17v15h9v14h14v45h13v-46h30v26h48v-49h17v25h9v-46h12v-8h20v55h24v-9h27v21h20v-43h29v49h30v-53h18v-12h21v49h20v-23h24v25h27v15h16v73Z"
        />
        <g id={id("palm")} fill="#082e26" stroke={gold} strokeWidth=".95">
          <path d="M-4 1Q0-32-3-68Q4-38 1 1" />
          <path d="M-2-65C-8-81-29-76-38-59C-26-65-20-69-2-65C-18-68-32-55-33-44C-20-58-17-58-2-65C-14-52-13-45-12-38Q-9-52-2-65C10-54 17-49 18-42Q18-57-2-65Q16-65 33-51Q23-71-2-65C14-72 25-71 36-66Q20-83-2-65Q6-82 15-85Q1-85-2-65Q-8-87-24-84Q-12-82-2-65Z" />
          <path
            d="M-29-64l5-4-1 3 6-4-1 3 6-2M4-62l11 5m-31-1l-6 6m10-8-6 5M4-69l11-5m-7 10 13 5m-28-14-6-6"
            strokeWidth=".7"
          />
        </g>
        <g id={id("turret")}>
          <path
            d="M-29 5l7-71-2-3v-12l5 1 3 5 3-4 5 1 3 5 3-4h5l3 4 3-5h5l3 4 3-6 5-1v12l-2 3 7 71Z"
            fill={paint("clay")}
            stroke={gold}
            strokeWidth="1.4"
          />
          <path
            d="M-28 4l6-68q22 6 44 0l6 68Z"
            fill={paint("hatch")}
            opacity=".42"
          />
          <path
            d="M-24-70Q0-63 24-70M-22-66Q0-59 22-66M-23-53Q0-46 23-53M-26-23Q0-17 26-23"
            stroke={gold}
            strokeWidth=".9"
          />
          <path
            d="M-17-61v6m10-5v6M4-60v6m11-7v6M-12-39v8M4-37v8m13-10v8"
            stroke="#07261d"
            strokeWidth="2.6"
          />
          <path
            d="M-20-42l-2 15m3-13-1 11m25 16v9m11-11 1 7"
            stroke={gold}
            strokeWidth=".7"
          />
        </g>
      </defs>

      {/* Fine celestial arcs and guide marks. */}
      <ellipse cx="320" cy="248" rx="317" ry="235" fill={paint("sky")} />
      <g mask={paint("fade")}>
        <g stroke={jade} strokeWidth=".85" opacity=".43">
          <path d="M49 303A273 273 0 0 1 595 303" strokeDasharray="1 7" />
          <path d="M61 303A261 261 0 0 1 583 303" />
          <path d="M88 303A234 234 0 0 1 556 303" strokeDasharray="1 4" />
          <path d="M46 222L97 119L156 173L194 67L233 139M411 109L482 82L558 136L507 169L596 228" />
          <path d="M26 268Q136 14 365 170T625 175M28 171Q338 338 558 136M228 310Q368 35 672 236" />
        </g>
        <g stroke={gold} strokeWidth="1" opacity=".88">
          <path d="M46 222Q181 25 365 170Q465 52 596 228" />
          <path d="M97 119Q262 121 326 286Q383 132 482 82" />
          <path
            d="M46 222Q89 246 156 231M343 80Q436 127 507 169M156 231Q170 132 194 67"
            opacity=".57"
          />
          <path d="M156 173Q304 3 507 169" strokeDasharray="2 4" />
          <path d="M194 67Q248 162 316 222Q359 122 411 109" strokeWidth=".8" />
        </g>
        {lights.map(([x, y], i) => (
          <use
            key={x}
            href={ref("beacon")}
            transform={`translate(${x} ${y}) scale(${i % 3 === 0 ? 1.25 : 0.78})`}
          />
        ))}
        <g opacity=".86">
          <use href={ref("star")} x="304" y="42" />
          <use href={ref("star")} x="120" y="209" />
          <use href={ref("star")} x="386" y="79" />
          <use href={ref("star")} x="577" y="204" />
          <use href={ref("star")} x="212" y="178" />
          <path
            d="M59 127h1M74 200h1M114 143h1M137 101h1M191 149h1M204 110h1M219 87h1M228 56h1M248 110h1M273 64h1M317 29h1M355 67h1M373 121h1M403 133h1M416 74h1M438 94h1M467 123h1M531 118h1M562 161h1M585 163h1M492 210h1M228 212h1"
            stroke={gold}
            strokeWidth="1.7"
          />
        </g>

        {/* Distant streets and the Al Faisaliah Tower. */}
        <use
          href={ref("far")}
          fill={paint("mist")}
          stroke={jade}
          strokeWidth=".7"
          opacity=".7"
        />
        <use href={ref("far")} fill={paint("windows")} opacity=".5" />
        <g stroke={gold}>
          <path d="M156 135V186M152 165h8M150 178h12" />
          <use href={ref("star")} x="156" y="135" stroke="none" />
          <path
            d="M109 357Q142 256 156 159Q170 256 203 357L156 363Z"
            fill="#124639"
            strokeWidth="1.4"
          />
          <path
            d="M110 356L136 248L156 164L176 248L201 356M156 164V357M142 244L186 293L121 328M170 244L126 293L191 328"
            strokeWidth=".9"
          />
          <path d="M117 336L138 250H174L196 336Z" fill={paint("grid")} />
          <path
            d="M156 176L140 239L156 208L172 239Z"
            fill={paint("mist")}
            strokeWidth=".7"
          />
          <path
            d="M141 207H171M140 214H172M137 246H175M134 250H178M131 267H181M125 290H187M119 314H193"
            strokeWidth="1.3"
          />
          <circle cx="156" cy="231" r="31" fill={paint("halo")} stroke="none" />
          <circle
            cx="156"
            cy="231"
            r="13"
            fill={paint("orb")}
            strokeWidth="1.25"
          />
          <path
            d="M144 230Q156 235 168 230M145 225Q156 229 167 225M149 240Q156 244 163 240"
            stroke="#735d35"
            strokeWidth=".65"
          />
        </g>

        {/* Triangulated glass faces of the financial district. */}
        <g stroke={jade} strokeWidth="1.1">
          <use href={ref("pif")} fill={paint("glass")} />
          <use href={ref("pif")} fill={paint("lattice")} opacity=".75" />
          <path
            d="M424 126L432 207L448 168ZM390 325L432 207L455 334Z"
            fill="#07372e"
            opacity=".82"
          />
          <path
            d="M398 174L432 207L424 126M398 174L407 260L432 207L452 254L407 260L390 325M407 260L444 319"
            stroke={gold}
          />
          <path
            d="M461 342L467 219L490 189L514 234L520 342Z"
            fill={paint("glass")}
          />
          <path
            d="M490 189L482 237L467 219L464 284L482 237L518 298L484 274L480 341"
            fill={paint("hatch")}
          />
          <path
            d="M490 189L482 237L514 234L484 274L518 298L480 341M484 274L464 284L480 341"
            stroke={gold}
          />
          <path d="M194 318V240L208 218L225 235V318Z" fill={paint("glass")} />
          <path d="M194 240L208 243L225 235M208 218V318M197 260L207 243L224 266L207 285L195 275" />
        </g>

        {/* Kingdom Centre, the skybridge and its open inverted arch. */}
        <path
          d="M343 80L354 87Q366 254 365 371L352 374Z"
          fill={paint("hatch")}
          stroke={jade}
        />
        <path
          d="M260 94C285 213 317 211 344 93L337 89C312 210 280 212 260 94Z"
          fill="#97b492"
          stroke={gold}
        />
        <use
          href={ref("crown")}
          fill={paint("glass")}
          stroke={gold}
          strokeWidth="1.6"
        />
        <use href={ref("crown")} fill={paint("grid")} opacity=".68" />
        <path
          d="M253 86L343 80L344 89L253 95Z"
          fill={paint("clay")}
          stroke={gold}
        />
        <path
          d="M256 89L341 83M257 92L341 86M259 95C253 195 252 253 252 333M337 89Q345 200 344 337M343 80Q351 208 352 374"
          stroke={gold}
        />
        <path
          d="M259 102C277 222 316 225 338 98M259 112C278 231 317 233 338 108"
          stroke={gold}
          strokeWidth=".8"
        />
        <path
          d="M263 124Q255 213 259 328M269 146Q263 225 266 351M276 165Q270 226 273 322M331 130Q338 237 336 322"
          stroke={jade}
          opacity=".82"
        />
        <path
          d="M253 234L343 227M252 277L344 272M258 309L343 305"
          stroke={gold}
          strokeWidth=".6"
        />
        <path d="M257 98L248 298L259 207Z" fill={gold} opacity=".3" />
        <path d="M338 110L342 273L324 226Z" fill={jade} opacity=".12" />
        <path
          d="M279 221h6m4 0h4m4 9h4m22-12h6m-22 36h4m-42 19h5m8 0h3m14-5h7m16 17h5m-36 5h4"
          stroke={gold}
          strokeWidth="1.3"
          opacity=".72"
        />
        <use href={ref("beacon")} x="343" y="80" />

        {/* Nearer streets, layered roofs and shop lights. */}
        <use href={ref("blocks")} fill="#12493d" stroke={jade} />
        <use href={ref("blocks")} fill={paint("windows")} />
        <path
          d="M83 284l8 6v40h-8ZM130 289l8 6v45h-8ZM217 270l9 11v33h-9ZM282 298l11 8v22h-11ZM348 275l9 11v43h-9ZM389 246l10 8v50h-10ZM489 270l9 5v25h-9ZM558 254l12 9v45h-12Z"
          fill="#042d24"
          stroke="#3f735b"
          strokeWidth=".8"
        />
        <path
          d="M200 274h14m-14 13h5m2 6h5m-14 13h5m157-42h8m9-8h6m-9 18h6m8 27h6m72-16h6m70-26h11m-6 10h7m-16 12h7"
          stroke={gold}
          opacity=".87"
        />
        <path
          d="M55 373V337H88V305H104V333H125V346H152V311H166V335H192V318H221V345H239V324L264 317V355H318V330H369V288H387V317H405V321H448V312H480V331H494V304H529V343H562V325H588V344H625V402H55Z"
          fill="#0a3c32"
          stroke={jade}
        />
        <path
          d="M91 315h10m-10 5h10m-10 5h10m54-6h8m-8 5h8m-8 5h8m88-1h10m-10 5h10m112-38h10m-10 7h10m-10 7h10m-10 7h10m119-5h28m-28 6h28m-28 6h28m-28 6h28"
          stroke={gold}
          opacity=".86"
        />
        <path
          d="M0 352L128 364L246 353L374 370L640 338V421H0Z"
          fill="#07372d"
        />
        <use href={ref("palm")} transform="translate(93 389) scale(.7)" />
        <use href={ref("palm")} transform="translate(135 391)" />
        <use href={ref("palm")} transform="translate(170 394) scale(.64)" />
        <use href={ref("palm")} transform="translate(532 392) scale(.9)" />
        <use href={ref("palm")} transform="translate(568 390) scale(.68)" />

        {/* Battered mud-brick towers and crenellated Najdi courtyard walls. */}
        <g stroke={gold}>
          <path
            d="M137 401V363L231 347V402M403 404V346L517 360V402"
            fill="#254b38"
          />
          <path
            d="M137 371L231 354M137 374L231 357M403 353L517 367M403 356L517 370"
            strokeWidth=".7"
          />
          <path
            d={repeat(
              10,
              i =>
                `M${145 + i * 8} ${377 - i * 1.4}v5M${433 + i * 8} ${367 + i}v5`
            )}
            strokeWidth="1.5"
          />
          <path d="M218 401V343H267V323H367V343H418V401Z" fill="#655f3e" />
          <path
            d="M218 401V343H267V323H367V343H418V401Z"
            fill={paint("hatch")}
            opacity=".52"
          />
          <path
            d={repeat(10, i => `M${267 + 10 * i} 323l5-7 5 7`)}
            fill="#806e43"
          />
          <path
            d={repeat(
              5,
              i => `M${217 + 10 * i} 343l5-7 5 7M${367 + 10 * i} 343l5-7 5 7`
            )}
            fill="#827848"
          />
          <path d="M219 352H415M217 355H415M267 329H367M267 331H367M272 333V396M362 333V396" />
          <path
            d={repeat(9, i => `M${276 + 10 * i} 344l3-6 3 6Z`)}
            fill="#0e3228"
            stroke="none"
          />
          <path d="M295 397V353L300 348H334L339 353V397Z" fill="#234033" />
          <path d="M300 397V355L303 352H331L334 355V397Z" fill="#082b24" />
          <path
            d={repeat(7, i => `M${302 + 5 * i} 356V397`)}
            strokeWidth=".75"
            opacity=".88"
          />
          <path
            d="M301 362H333M301 375H333M301 388H333M317 353V397"
            strokeWidth="1.1"
          />
          <path
            d="M251 367v8m9-8v8m114-8v8m10-8v8m-104-13v10m72-10v10"
            stroke="#0c3429"
            strokeWidth="3"
          />
        </g>
        <use href={ref("turret")} x="216" y="394" />
        <use href={ref("turret")} x="418" y="394" />

        {/* Curving contours disappear into the background at the sides. */}
        <path d="M0 386Q199 400 326 397T640 381V467H0Z" fill={paint("shade")} />
        <g stroke={gold} strokeWidth="1.1">
          <path d="M0 379Q272 414 640 379M0 390Q291 420 640 388M104 402Q228 402 323 419T566 425M272 412Q467 407 605 394" />
          <path
            d="M31 399Q213 410 279 427T463 451M310 420Q471 412 640 399"
            opacity=".6"
          />
          <path
            d="M154 424Q246 431 282 444T418 463M383 434Q530 435 593 412"
            strokeWidth=".8"
            opacity=".42"
          />
        </g>
      </g>
    </svg>
  );
}
