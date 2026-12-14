// Taste back-of-house training (Dec 2026). The course itself (day titles and
// video slots) lives in hubConfig/training and is edited in the Hub Editor;
// these are the days it starts with. Quiz questions are in trainingQuiz/day-N
// (admins only) and are dealt and marked by the server (functions/training.js).
export const TRAINING_DAYS = 5;
export const PASS_MARK = 80;
export const QUIZ_SIZE = 20;
export const DEFAULT_DAYS = [
  { title: 'Kitchen basics & safety', videos: [] },
  { title: 'Sauces & stocks', videos: [] },
  { title: 'Fresh pasta', videos: [] },
  { title: 'Entrées & the line', videos: [] },
  { title: 'Desserts & closing', videos: [] },
];
export const courseDays = (cfg) => DEFAULT_DAYS.map((d, i) => ({ ...d, ...(cfg?.days?.[i] ?? {}), videos: cfg?.days?.[i]?.videos ?? [] }));
// Who looks after trainees (with admins), once training is open.
export const TRAINING_MANAGER_JOBS = ['General Manager', 'Assistant Manager', 'Executive Chef', 'Kitchen Manager', 'COO', 'Culinary Director', 'Culinary Manager'];
