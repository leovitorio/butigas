// Jãozinho, o assistente: o botijão da logo com rosto e braços. Ele pisca e, com "acenando", dá tchau.
export default function AvatarButi({ tamanho = 64, acenando = false }) {
  return (
    <svg className={`buti ${acenando ? 'buti-acena' : ''}`} viewBox="-40 10 592 500" width={tamanho} height={tamanho * (500 / 592)} aria-hidden="true">
      {/* braços, atrás do corpo */}
      <path d="M92 312Q22 318 14 382" fill="none" stroke="#0b3a78" strokeWidth="34" strokeLinecap="round" />
      <path className="buti-braco" d="M420 300Q492 290 508 206" fill="none" stroke="#0b3a78" strokeWidth="34" strokeLinecap="round" />
      {/* corpo: os mesmos traços da logo */}
      <path fill="#0b3a78" fillRule="evenodd" d="M178 34H334Q352 34 356 52L368 122H144L156 52Q160 34 178 34ZM190 56H236Q244 56 244 64V82Q244 90 236 90H190Q182 90 182 82V64Q182 56 190 56ZM276 56H322Q330 56 330 64V82Q330 90 322 90H276Q268 90 268 82V64Q268 56 276 56Z" />
      <path fill="#0b3a78" d="M148 440H364L374 490Q377 500 366 500H146Q135 500 138 490Z" />
      <path fill="#1a63c4" d="M256 114C386 114 434 164 434 262V318C434 418 376 454 256 454C136 454 78 418 78 318V262C78 164 126 114 256 114Z" />
      <path d="M118 250C120 196 146 168 190 158" fill="none" stroke="#fff" strokeOpacity=".35" strokeWidth="16" strokeLinecap="round" />
      {/* rosto */}
      <g className="buti-olhos">
        <ellipse cx="196" cy="238" rx="36" ry="43" fill="#fff" /><ellipse cx="316" cy="238" rx="36" ry="43" fill="#fff" />
        <circle cx="202" cy="244" r="21" fill="#142033" /><circle cx="310" cy="244" r="21" fill="#142033" />
        <circle cx="210" cy="235" r="7" fill="#fff" /><circle cx="318" cy="235" r="7" fill="#fff" />
      </g>
      <path d="M214 302Q256 344 298 302" fill="none" stroke="#fff" strokeWidth="15" strokeLinecap="round" />
      {/* a chama da logo, na barriga */}
      <g transform="translate(256 396) scale(.29) translate(-256 -235)">
        <path className="buti-chama" d="M256 70c18 70 96 112 96 210 0 66-43 120-96 120s-96-54-96-120c0-46 22-78 44-104 4 34 18 56 40 66-12-74 0-128 12-172z" fill="#fff" />
        <path d="M256 250c10 34 48 54 48 100 0 30-22 52-48 52s-48-22-48-52c0-26 14-42 26-52 2 18 10 28 20 32-4-34 0-58 2-80z" fill="#A9A9A9" />
      </g>
    </svg>
  );
}
