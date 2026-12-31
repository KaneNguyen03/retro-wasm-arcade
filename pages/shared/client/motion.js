export const motion = { calm: false, asked: matchMedia('(prefers-reduced-motion: reduce)').matches };
export const setCalm = v => {
  motion.calm = v;
  document.documentElement.classList.toggle('calm', v);
};
