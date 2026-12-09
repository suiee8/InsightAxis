export function MarketObservatoryGraphic() {
  return (
    <figure className="market-observatory-art" aria-hidden="true">
      <svg viewBox="0 0 620 500" role="presentation">
        <defs>
          <linearGradient id="observatory-line" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0" stopColor="var(--brand-white)" stopOpacity=".18" />
            <stop offset=".48" stopColor="var(--accent-text)" stopOpacity=".92" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity=".32" />
          </linearGradient>
          <linearGradient id="observatory-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity=".16" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g className="market-orbits" fill="none" stroke="url(#observatory-line)">
          <ellipse cx="310" cy="248" rx="228" ry="92" transform="rotate(-24 310 248)" />
          <ellipse cx="310" cy="248" rx="188" ry="150" transform="rotate(42 310 248)" />
          <ellipse cx="310" cy="248" rx="148" ry="205" transform="rotate(75 310 248)" />
          <circle cx="310" cy="248" r="115" strokeDasharray="2 12" opacity=".6" />
        </g>
        <g className="market-grid" fill="none" stroke="var(--brand-white)" strokeOpacity=".12">
          <path d="M96 328H524M120 374H500M164 420H456" />
          <path d="M160 300V424M236 280V424M312 258V424M388 278V424M464 310V424" />
        </g>
        <path d="M112 350 188 324 264 338 340 270 416 284 492 206 536 222V424H112Z" fill="url(#observatory-fill)" />
        <path d="M112 350 188 324 264 338 340 270 416 284 492 206 536 222" fill="none" stroke="url(#observatory-line)" strokeWidth="2.5" />
        <g fill="var(--canvas)" stroke="var(--accent-text)" strokeWidth="1.5">
          <path d="M176 300V347M166 312H186V334H166Z" />
          <path d="M252 315V360M242 324H262V345H242Z" />
          <path d="M328 245V300M318 257H338V283H318Z" />
          <path d="M404 255V307M394 266H414V291H394Z" />
          <path d="M480 180V241M470 194H490V218H470Z" />
        </g>
        <g fill="var(--accent)">
          <circle cx="112" cy="350" r="3" />
          <circle cx="264" cy="338" r="3" />
          <circle cx="416" cy="284" r="3" />
          <circle cx="536" cy="222" r="3" />
        </g>
        <g fill="var(--brand-white)" opacity=".72">
          <circle cx="108" cy="150" r="1.5" />
          <circle cx="206" cy="78" r="1.5" />
          <circle cx="472" cy="106" r="1.5" />
          <circle cx="548" cy="338" r="1.5" />
          <circle cx="78" cy="280" r="1.5" />
        </g>
        <g stroke="var(--accent-text)" strokeOpacity=".72">
          <path d="M310 32V66M310 430V464M70 248H104M516 248H550" />
          <path d="m306 48 4-8 4 8M306 448l4 8 4-8M86 244l8 4-8 4M534 244l-8 4 8 4" />
        </g>
      </svg>
      <figcaption>MARKET FIELD / 01</figcaption>
    </figure>
  );
}
