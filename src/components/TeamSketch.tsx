import styles from '@/styles/Team.module.css';

// One continuous line for both the stroke and the pencil tip.
const outline = `M39 58 C30 52 28 68 39 70
  C42 82 52 90 64 90 C76 90 86 82 89 70
  C100 68 98 52 89 58 Q86 45 76 42
  Q70 48 59 49 Q63 45 64 41 Q55 49 45 50 L39 58
  C33 39 45 29 58 30 C64 23 79 27 82 34
  C94 36 94 48 89 58`;

export default function TeamSketch() {
  return (
    <svg
      aria-hidden="true"
      className={styles.sketch}
      viewBox="0 0 128 128"
      stroke="currentColor"
      strokeWidth="2.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    >
      <path d={outline} stroke="#e7e7e4" />
      <g className={styles.drawing}>
        <path className={styles.outline} pathLength="1" d={outline} />
        <g className={styles.features}>
          <path d="M46 57 Q50 54 55 56 M72 56 Q77 53 81 56 M63 62 L61 69 L65 70 M56 77 Q64 82 72 76" />
          <g className={styles.blink} fill="currentColor" stroke="none">
            <ellipse cx="51" cy="63" rx="2.6" ry="3.5" />
            <ellipse cx="76" cy="63" rx="2.6" ry="3.5" />
          </g>
          <path d="M54 89 L54 96 Q64 104 74 96 L74 89 M54 95 Q40 98 34 104 M74 95 Q88 98 94 104" />
        </g>
        <path
          className={styles.spark}
          d="M29 31 Q29 39 22 40 Q29 40 29 48 Q30 40 37 40 Q30 39 29 31Z"
          fill="currentColor"
          strokeWidth="1.6"
        />
      </g>
      <g className={styles.pencil}>
        <animateMotion
          path={outline}
          dur="4s"
          calcMode="linear"
          keyTimes="0;0.58;1"
          keyPoints="0;1;1"
          repeatCount="indefinite"
        />
        <g transform="rotate(34) scale(.78)" strokeWidth="2">
          <path
            d="M0 0 L-4 -8 V-29 Q-4 -32 -1 -32 H1 Q4 -32 4 -29 V-8Z"
            fill="white"
          />
          <path d="M-4 -8 V-25 H4 V-8Z" fill="currentColor" />
          <path d="M0 -11 V-22" stroke="white" strokeWidth="1.3" />
        </g>
      </g>
    </svg>
  );
}
