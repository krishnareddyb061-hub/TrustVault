export function HeroVaultIllustration({ className = 'w-full h-auto' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 560 420"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="TrustVault encrypted document control center illustration"
    >
      <defs>
        <linearGradient id="tvHeroCard" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#16254A" />
          <stop offset="100%" stopColor="#0E1730" />
        </linearGradient>
        <linearGradient id="tvCyanBeam" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#36C5F0" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#3157D5" stopOpacity="0.08" />
        </linearGradient>
      </defs>

      <rect x="28" y="34" width="504" height="344" rx="26" fill="url(#tvHeroCard)" stroke="#294077" strokeWidth="1.5" />
      <circle cx="468" cy="96" r="88" fill="url(#tvCyanBeam)" />

      {/* Top Window Chrome */}
      <rect x="52" y="56" width="456" height="38" rx="10" fill="#101B35" stroke="#263B6B" />
      <circle cx="74" cy="75" r="5" fill="#DC4555" />
      <circle cx="92" cy="75" r="5" fill="#F2A93B" />
      <circle cx="110" cy="75" r="5" fill="#16A36A" />
      <rect x="142" y="68" width="196" height="14" rx="7" fill="#1D2F5B" />
      <rect x="404" y="66" width="88" height="18" rx="9" fill="#16A36A" fillOpacity="0.2" stroke="#16A36A" strokeOpacity="0.6" />
      <circle cx="418" cy="75" r="3.5" fill="#16A36A" />

      {/* Protected Document Card */}
      <rect x="52" y="114" width="248" height="236" rx="16" fill="#FFFFFF" />
      <rect x="72" y="136" width="44" height="44" rx="12" fill="#EBF0FB" />
      <path d="M88 152H100L106 158V170H88V152Z" stroke="#3157D5" strokeWidth="2" strokeLinejoin="round" />
      <rect x="128" y="140" width="136" height="12" rx="6" fill="#18243A" />
      <rect x="128" y="160" width="94" height="8" rx="4" fill="#69758A" fillOpacity="0.45" />

      <rect x="72" y="198" width="208" height="10" rx="5" fill="#EDF1F8" />
      <rect x="72" y="218" width="184" height="10" rx="5" fill="#EDF1F8" />
      <rect x="72" y="238" width="196" height="10" rx="5" fill="#EDF1F8" />

      {/* Watermark band inside preview */}
      <rect x="72" y="268" width="208" height="62" rx="12" fill="#F5F7FB" stroke="#DCE3F0" strokeDasharray="4 4" />
      <text x="176" y="295" textAnchor="middle" fill="#3157D5" fontSize="11" fontWeight="700" letterSpacing="1.5">
        WATERMARKED STREAM
      </text>
      <text x="176" y="313" textAnchor="middle" fill="#69758A" fontSize="10">
        View Only • Instant Revoke Ready
      </text>

      {/* Right Control Cards */}
      <rect x="320" y="114" width="188" height="110" rx="16" fill="#101B35" stroke="#2D4682" />
      <circle cx="352" cy="148" r="16" fill="#3157D5" fillOpacity="0.25" />
      <path d="M352 139L360 143V149C360 154.5 356.5 158.5 352 160C347.5 158.5 344 154.5 344 149V143L352 139Z" stroke="#36C5F0" strokeWidth="2" />
      <rect x="378" y="138" width="104" height="10" rx="5" fill="#FFFFFF" />
      <rect x="378" y="155" width="76" height="8" rx="4" fill="#94A3B8" />
      <rect x="336" y="180" width="74" height="24" rx="12" fill="#16A36A" fillOpacity="0.2" stroke="#16A36A" />
      <text x="373" y="196" textAnchor="middle" fill="#86EFAC" fontSize="10" fontWeight="700">
        VERIFIED
      </text>
      <rect x="418" y="180" width="74" height="24" rx="12" fill="#DC4555" fillOpacity="0.22" stroke="#DC4555" />
      <text x="455" y="196" textAnchor="middle" fill="#FDA4AF" fontSize="10" fontWeight="700">
        REVOKE
      </text>

      {/* Audit Hash Chain Card */}
      <rect x="320" y="240" width="188" height="110" rx="16" fill="#101B35" stroke="#2D4682" />
      <rect x="338" y="258" width="96" height="10" rx="5" fill="#36C5F0" />
      <rect x="338" y="278" width="150" height="8" rx="4" fill="#334E88" />
      <rect x="338" y="294" width="132" height="8" rx="4" fill="#334E88" />
      <circle cx="348" cy="324" r="6" fill="#16A36A" />
      <path d="M356 324H390" stroke="#36C5F0" strokeWidth="2" strokeLinecap="round" />
      <circle cx="398" cy="324" r="6" fill="#3157D5" />
      <path d="M406 324H440" stroke="#36C5F0" strokeWidth="2" strokeLinecap="round" />
      <circle cx="448" cy="324" r="6" fill="#36C5F0" />
    </svg>
  )
}

export function AuthShieldIllustration({ className = 'w-full h-auto' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 420 300"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="Encrypted authentication and session protection"
    >
      <rect x="28" y="24" width="364" height="252" rx="22" fill="#152345" stroke="#294077" />
      <circle cx="210" cy="142" r="82" fill="#3157D5" fillOpacity="0.16" />
      <path
        d="M210 66L272 92V146C272 188 245 218 210 232C175 218 148 188 148 146V92L210 66Z"
        fill="#101B35"
        stroke="#36C5F0"
        strokeWidth="3"
      />
      <rect x="188" y="134" width="44" height="36" rx="8" fill="#3157D5" />
      <path d="M196 134V122C196 114.268 202.268 108 210 108C217.732 108 224 114.268 224 122V134" stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" />
      <circle cx="210" cy="151" r="4" fill="#FFFFFF" />
      <rect x="74" y="216" width="108" height="28" rx="14" fill="#1D2F5B" stroke="#3157D5" />
      <text x="128" y="234" textAnchor="middle" fill="#E2E8F0" fontSize="10" fontWeight="600">
        Argon2id + CSRF
      </text>
      <rect x="238" y="216" width="112" height="28" rx="14" fill="#16A36A" fillOpacity="0.2" stroke="#16A36A" />
      <text x="294" y="234" textAnchor="middle" fill="#86EFAC" fontSize="10" fontWeight="600">
        HttpOnly Session
      </text>
    </svg>
  )
}

export function DocumentVaultIllustration({ className = 'w-44 h-auto' }: { className?: string }) {
  return (
    <svg viewBox="0 0 240 170" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
      <circle cx="120" cy="85" r="72" fill="#EBF0FB" />
      <rect x="58" y="42" width="124" height="90" rx="14" fill="#FFFFFF" stroke="#DCE3F0" strokeWidth="2" />
      <rect x="76" y="60" width="54" height="10" rx="5" fill="#101B35" />
      <rect x="76" y="78" width="88" height="8" rx="4" fill="#CBD5E1" />
      <rect x="76" y="94" width="72" height="8" rx="4" fill="#CBD5E1" />
      <circle cx="174" cy="120" r="24" fill="#3157D5" />
      <path d="M174 109L184 113.5V120.5C184 126.5 179.5 131 174 133C168.5 131 164 126.5 164 120.5V113.5L174 109Z" stroke="#FFFFFF" strokeWidth="2" />
    </svg>
  )
}

export function ShareNetworkIllustration({ className = 'w-44 h-auto' }: { className?: string }) {
  return (
    <svg viewBox="0 0 240 170" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
      <circle cx="120" cy="85" r="72" fill="#E6F6FD" />
      <path d="M84 88L148 56M84 88L148 118" stroke="#3157D5" strokeWidth="3" strokeLinecap="round" />
      <circle cx="80" cy="88" r="22" fill="#101B35" />
      <circle cx="154" cy="54" r="18" fill="#FFFFFF" stroke="#36C5F0" strokeWidth="3" />
      <circle cx="154" cy="120" r="18" fill="#FFFFFF" stroke="#16A36A" strokeWidth="3" />
      <path d="M74 88L79 93L88 83" stroke="#36C5F0" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function AccessDeniedIllustration({ className = 'w-44 h-auto' }: { className?: string }) {
  return (
    <svg viewBox="0 0 240 170" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
      <circle cx="120" cy="85" r="72" fill="#FEEBEE" />
      <path d="M120 38L166 56V92C166 118 146 138 120 148C94 138 74 118 74 92V56L120 38Z" fill="#FFFFFF" stroke="#DC4555" strokeWidth="3" />
      <path d="M106 78L134 106M134 78L106 106" stroke="#DC4555" strokeWidth="4" strokeLinecap="round" />
    </svg>
  )
}

export function SecurityMonitorIllustration({ className = 'w-44 h-auto' }: { className?: string }) {
  return (
    <svg viewBox="0 0 240 170" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
      <circle cx="120" cy="85" r="72" fill="#EBF0FB" />
      <rect x="50" y="42" width="140" height="86" rx="14" fill="#101B35" />
      <path d="M68 102L92 84L114 92L140 66L170 76" stroke="#36C5F0" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="140" cy="66" r="5" fill="#16A36A" />
      <circle cx="170" cy="76" r="5" fill="#36C5F0" />
    </svg>
  )
}
