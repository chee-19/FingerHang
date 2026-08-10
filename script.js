'use strict';

const WORKOUTS_KEY = 'fingerHangWorkouts';
const SOUND_KEY = 'fingerHangSoundEnabled';
const PREPARE_SECONDS = 10;

const elements = {
  setupScreen: document.querySelector('#setup-screen'),
  timerScreen: document.querySelector('#timer-screen'),
  form: document.querySelector('#workout-form'),
  setupTitle: document.querySelector('#setup-title'),
  name: document.querySelector('#workout-name'),
  hangDuration: document.querySelector('#hang-duration'),
  restDuration: document.querySelector('#rest-duration'),
  reps: document.querySelector('#rep-count'),
  sets: document.querySelector('#set-count'),
  recoveryDuration: document.querySelector('#recovery-duration'),
  durationPreview: document.querySelector('#duration-preview'),
  formError: document.querySelector('#form-error'),
  saveButton: document.querySelector('#save-workout'),
  cancelEdit: document.querySelector('#cancel-edit'),
  savedList: document.querySelector('#saved-workouts'),
  emptyState: document.querySelector('#empty-state'),
  savedCount: document.querySelector('#saved-count'),
  soundEnabled: document.querySelector('#sound-enabled'),
  soundLabel: document.querySelector('#sound-label'),
  timerName: document.querySelector('#timer-workout-name'),
  phase: document.querySelector('#phase-label'),
  timer: document.querySelector('#timer-display'),
  set: document.querySelector('#set-display'),
  rep: document.querySelector('#rep-display'),
  progressTrack: document.querySelector('.progress-track'),
  progressFill: document.querySelector('#progress-fill'),
  timerControls: document.querySelector('#timer-controls'),
  pauseResume: document.querySelector('#pause-resume'),
  reset: document.querySelector('#reset-workout'),
  completionSummary: document.querySelector('#completion-summary'),
  summaryName: document.querySelector('#summary-name'),
  summaryTotalTime: document.querySelector('#summary-total-time'),
  summaryHangTime: document.querySelector('#summary-hang-time'),
  summaryReps: document.querySelector('#summary-reps'),
  summarySets: document.querySelector('#summary-sets'),
  done: document.querySelector('#done-workout')
};

let savedWorkouts = loadWorkouts();
let soundEnabled = loadSoundPreference();
let editingId = null;
let timerState = null;
let timerId = null;
let audioContext = null;
let wakeLock = null;
let wakeLockPending = false;

// Storage
function loadWorkouts() {
  try {
    const saved = JSON.parse(localStorage.getItem(WORKOUTS_KEY));
    return Array.isArray(saved) ? saved.map(normalizeWorkout).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function storeWorkouts() {
  try {
    localStorage.setItem(WORKOUTS_KEY, JSON.stringify(savedWorkouts));
    return true;
  } catch {
    return false;
  }
}

function loadSoundPreference() {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'false';
  } catch {
    return true;
  }
}

function storeSoundPreference() {
  try {
    localStorage.setItem(SOUND_KEY, String(soundEnabled));
  } catch {
    // The toggle still works for the current page if storage is unavailable.
  }
}

// Version 1 presets had no reps or recovery. Each old set becomes one rep and
// the former between-set rest becomes recovery, preserving the old sequence.
function normalizeWorkout(workout) {
  if (!workout || typeof workout !== 'object') return null;
  const normalized = {
    id: typeof workout.id === 'string' ? workout.id : makeId(),
    name: typeof workout.name === 'string' ? workout.name.trim() : '',
    hangDuration: Number(workout.hangDuration),
    restDuration: Number(workout.restDuration),
    reps: workout.reps === undefined ? 1 : Number(workout.reps),
    sets: Number(workout.sets),
    recoveryDuration: workout.recoveryDuration === undefined
      ? Number(workout.restDuration)
      : Number(workout.recoveryDuration)
  };
  return isValidWorkout(normalized) ? normalized : null;
}

function isValidWorkout(workout) {
  return Boolean(workout && typeof workout.name === 'string' && workout.name.trim() &&
    Number.isInteger(workout.hangDuration) && workout.hangDuration > 0 &&
    Number.isInteger(workout.restDuration) && workout.restDuration > 0 &&
    Number.isInteger(workout.reps) && workout.reps > 0 &&
    Number.isInteger(workout.sets) && workout.sets > 0 &&
    Number.isInteger(workout.recoveryDuration) && workout.recoveryDuration > 0);
}

function makeId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
}

// Setup form and saved-workout UI
function readForm(showErrors = true) {
  const workout = {
    name: elements.name.value.trim(),
    hangDuration: Number(elements.hangDuration.value),
    restDuration: Number(elements.restDuration.value),
    reps: Number(elements.reps.value),
    sets: Number(elements.sets.value),
    recoveryDuration: Number(elements.recoveryDuration.value)
  };

  if (!showErrors) return isValidWorkout(workout) ? workout : null;
  const fields = [elements.name, elements.hangDuration, elements.restDuration,
    elements.reps, elements.sets, elements.recoveryDuration];
  fields.forEach((field) => field.removeAttribute('aria-invalid'));

  if (!workout.name) return showFormError('Enter a workout name.', elements.name);
  if (!Number.isInteger(workout.hangDuration) || workout.hangDuration < 1) return showFormError('Hang duration must be a whole number of at least 1 second.', elements.hangDuration);
  if (!Number.isInteger(workout.restDuration) || workout.restDuration < 1) return showFormError('Rest duration must be a whole number of at least 1 second.', elements.restDuration);
  if (!Number.isInteger(workout.reps) || workout.reps < 1) return showFormError('Reps must be a whole number of at least 1.', elements.reps);
  if (!Number.isInteger(workout.sets) || workout.sets < 1) return showFormError('Sets must be a whole number of at least 1.', elements.sets);
  if (!Number.isInteger(workout.recoveryDuration) || workout.recoveryDuration < 1) return showFormError('Recovery duration must be a whole number of at least 1 second.', elements.recoveryDuration);

  elements.formError.textContent = '';
  return workout;
}

function showFormError(message, field) {
  elements.formError.textContent = message;
  field.setAttribute('aria-invalid', 'true');
  field.focus();
  return null;
}

function fillForm(workout) {
  elements.name.value = workout.name;
  elements.hangDuration.value = workout.hangDuration;
  elements.restDuration.value = workout.restDuration;
  elements.reps.value = workout.reps;
  elements.sets.value = workout.sets;
  elements.recoveryDuration.value = workout.recoveryDuration;
  updateDurationPreview();
}

function beginEditing(workout) {
  editingId = workout.id;
  fillForm(workout);
  elements.setupTitle.textContent = 'Edit workout';
  elements.saveButton.textContent = 'Save changes';
  elements.cancelEdit.hidden = false;
  elements.formError.textContent = '';
  elements.name.focus();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function cancelEditing() {
  editingId = null;
  elements.form.reset();
  elements.setupTitle.textContent = 'Build a workout';
  elements.saveButton.textContent = 'Save workout';
  elements.cancelEdit.hidden = true;
  elements.formError.textContent = '';
  updateDurationPreview();
}

function renderSavedWorkouts() {
  elements.savedList.replaceChildren();
  elements.savedCount.textContent = String(savedWorkouts.length);
  elements.emptyState.hidden = savedWorkouts.length > 0;

  savedWorkouts.forEach((workout) => {
    const item = document.createElement('article');
    item.className = 'saved-item';
    const info = document.createElement('div');
    const name = document.createElement('h3');
    name.className = 'saved-name';
    name.textContent = workout.name;
    const details = document.createElement('p');
    details.className = 'saved-details';
    details.textContent = `${workout.hangDuration}s hang / ${workout.restDuration}s rest / ${workout.reps} reps / ${workout.sets} sets / ${workout.recoveryDuration}s recovery`;
    info.append(name, details);

    const actions = document.createElement('div');
    actions.className = 'saved-actions';
    actions.append(
      makeButton('Start', 'small-button start-saved', () => startWorkout(workout), `Start ${workout.name}`),
      makeButton('Edit', 'small-button edit-saved', () => beginEditing(workout), `Edit ${workout.name}`),
      makeButton('Duplicate', 'small-button duplicate-saved', () => duplicateWorkout(workout), `Duplicate ${workout.name}`),
      makeButton('Delete', 'small-button delete-saved', () => deleteWorkout(workout.id), `Delete ${workout.name}`)
    );
    item.append(info, actions);
    elements.savedList.append(item);
  });
}

function makeButton(label, className, onClick, ariaLabel) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  button.setAttribute('aria-label', ariaLabel);
  button.addEventListener('click', onClick);
  return button;
}

function duplicateWorkout(workout) {
  const baseName = `${workout.name} Copy`;
  const existingNames = new Set(savedWorkouts.map((item) => item.name.toLowerCase()));
  let copyName = baseName;
  let number = 2;
  while (existingNames.has(copyName.toLowerCase())) copyName = `${baseName} ${number++}`;
  const copy = { ...workout, id: makeId(), name: copyName };
  savedWorkouts.push(copy);
  if (!storeWorkouts()) savedWorkouts.pop();
  renderSavedWorkouts();
}

function deleteWorkout(id) {
  const previous = savedWorkouts;
  savedWorkouts = savedWorkouts.filter((workout) => workout.id !== id);
  if (!storeWorkouts()) savedWorkouts = previous;
  if (editingId === id) cancelEditing();
  renderSavedWorkouts();
}

function calculateDuration(workout) {
  const totalReps = workout.reps * workout.sets;
  return PREPARE_SECONDS +
    workout.hangDuration * totalReps +
    workout.restDuration * (workout.reps - 1) * workout.sets +
    workout.recoveryDuration * (workout.sets - 1);
}

function updateDurationPreview() {
  const values = {
    hangDuration: Number(elements.hangDuration.value),
    restDuration: Number(elements.restDuration.value),
    reps: Number(elements.reps.value),
    sets: Number(elements.sets.value),
    recoveryDuration: Number(elements.recoveryDuration.value)
  };
  const valid = Object.values(values).every((value) => Number.isInteger(value) && value > 0);
  elements.durationPreview.textContent = valid
    ? `Estimated duration: ${formatFriendlyDuration(calculateDuration(values))}`
    : 'Enter workout values to see the estimated duration.';
}

function formatFriendlyDuration(totalSeconds) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (!minutes) return `${seconds} sec`;
  if (!seconds) return `${minutes} min`;
  return `${minutes} min ${seconds} sec`;
}

// Sound
function updateSoundUI() {
  elements.soundEnabled.checked = soundEnabled;
  elements.soundLabel.textContent = soundEnabled ? 'Sound on' : 'Sound off';
}

function enableAudio() {
  if (!soundEnabled) return;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  if (!audioContext) audioContext = new AudioContextClass();
  if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
}

function playTone(isPhaseChange) {
  if (!soundEnabled || !audioContext || audioContext.state !== 'running') return;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  const now = audioContext.currentTime;
  const duration = isPhaseChange ? 0.22 : 0.1;
  oscillator.type = isPhaseChange ? 'square' : 'sine';
  oscillator.frequency.setValueAtTime(isPhaseChange ? 880 : 520, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(isPhaseChange ? 0.22 : 0.12, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.start(now);
  oscillator.stop(now + duration + 0.01);
}

function playCompletionChime() {
  if (!soundEnabled || !audioContext || audioContext.state !== 'running') return;
  const notes = [523.25, 659.25, 783.99];
  const now = audioContext.currentTime;

  notes.forEach((frequency, index) => {
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    const startsAt = now + index * 0.24;
    const endsAt = startsAt + 0.34;
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(frequency, startsAt);
    gain.gain.setValueAtTime(0.0001, startsAt);
    gain.gain.exponentialRampToValueAtTime(0.16, startsAt + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, endsAt);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(startsAt);
    oscillator.stop(endsAt + 0.01);
  });
}

// Screen wake lock
async function requestWakeLock() {
  if (wakeLock || wakeLockPending || !timerState || timerState.complete || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
  wakeLockPending = true;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (!timerState || timerState.complete) {
      await lock.release();
      return;
    }
    wakeLock = lock;
    wakeLock.addEventListener('release', () => { wakeLock = null; }, { once: true });
  } catch {
    wakeLock = null;
  } finally {
    wakeLockPending = false;
  }
}

async function releaseWakeLock() {
  if (!wakeLock) return;
  const lock = wakeLock;
  wakeLock = null;
  try {
    await lock.release();
  } catch {
    // The browser may already have released it when the page became hidden.
  }
}

// Timer state machine. Absolute target timestamps prevent callback delays from
// accumulating, while the loop catches up after a suspended browser tab.
function startWorkout(workout) {
  enableAudio();
  clearInterval(timerId);
  const now = performance.now();
  timerState = {
    workout: { ...workout },
    phase: 'prepare',
    currentSet: 1,
    currentRep: 1,
    completedReps: 0,
    remainingMs: PREPARE_SECONDS * 1000,
    endsAt: now + PREPARE_SECONDS * 1000,
    startedAt: now,
    pausedTotalMs: 0,
    pausedAt: null,
    elapsedMs: 0,
    paused: false,
    complete: false,
    completionChimePlayed: false,
    lastBeepSecond: null
  };

  elements.setupScreen.hidden = true;
  elements.timerScreen.hidden = false;
  elements.completionSummary.hidden = true;
  elements.timerName.textContent = workout.name;
  elements.pauseResume.textContent = 'Pause';
  renderTimer();
  requestWakeLock();
  timerId = setInterval(tick, 100);
}

function tick() {
  if (!timerState || timerState.paused || timerState.complete) return;
  const now = performance.now();
  let phaseChanged = false;

  while (!timerState.complete && now >= timerState.endsAt) {
    advancePhase(timerState.endsAt);
    phaseChanged = true;
  }
  if (phaseChanged && !timerState.complete) playTone(true);
  if (!timerState.complete) {
    timerState.remainingMs = timerState.endsAt - now;
    if (!phaseChanged) playCountdownBeep();
  }
  renderTimer();
}

function advancePhase(previousPhaseEnd) {
  if (timerState.phase === 'prepare') {
    timerState.phase = 'hang';
    beginPhase(timerState.workout.hangDuration, previousPhaseEnd);
  } else if (timerState.phase === 'hang') {
    timerState.completedReps += 1;
    const finalRep = timerState.currentRep === timerState.workout.reps;
    const finalSet = timerState.currentSet === timerState.workout.sets;
    if (finalRep && finalSet) {
      completeWorkout(previousPhaseEnd);
    } else if (finalRep) {
      timerState.phase = 'recovery';
      beginPhase(timerState.workout.recoveryDuration, previousPhaseEnd);
    } else {
      timerState.phase = 'rest';
      beginPhase(timerState.workout.restDuration, previousPhaseEnd);
    }
  } else if (timerState.phase === 'rest') {
    timerState.currentRep += 1;
    timerState.phase = 'hang';
    beginPhase(timerState.workout.hangDuration, previousPhaseEnd);
  } else {
    timerState.currentSet += 1;
    timerState.currentRep = 1;
    timerState.phase = 'hang';
    beginPhase(timerState.workout.hangDuration, previousPhaseEnd);
  }
}

function beginPhase(seconds, startTime) {
  timerState.remainingMs = seconds * 1000;
  timerState.endsAt = startTime + timerState.remainingMs;
  timerState.lastBeepSecond = null;
}

function playCountdownBeep() {
  const seconds = Math.ceil(timerState.remainingMs / 1000);
  if (seconds >= 1 && seconds <= 3 && seconds !== timerState.lastBeepSecond) {
    timerState.lastBeepSecond = seconds;
    playTone(false);
  }
}

function completeWorkout(completedAt) {
  if (timerState.complete) return;
  clearInterval(timerId);
  timerId = null;
  timerState.complete = true;
  timerState.remainingMs = 0;
  timerState.elapsedMs = completedAt - timerState.startedAt - timerState.pausedTotalMs;
  if (!timerState.completionChimePlayed) {
    timerState.completionChimePlayed = true;
    playCompletionChime();
  }
  releaseWakeLock();
}

function renderTimer() {
  if (timerState.complete) {
    renderCompletion();
    return;
  }
  elements.timerScreen.className = `screen timer-screen ${timerState.phase}`;
  elements.completionSummary.hidden = true;
  elements.phase.textContent = timerState.phase === 'prepare' ? 'GET READY' : timerState.phase.toUpperCase();
  elements.timer.textContent = formatTimer(timerState.remainingMs);
  elements.set.textContent = `Set ${timerState.currentSet} of ${timerState.workout.sets}`;
  elements.rep.textContent = `Rep ${timerState.currentRep} of ${timerState.workout.reps}`;
  renderProgress();
}

function renderProgress() {
  const totalReps = timerState.workout.reps * timerState.workout.sets;
  const percentage = timerState.complete ? 100 : (timerState.completedReps / totalReps) * 100;
  elements.progressFill.style.width = `${percentage}%`;
  elements.progressTrack.setAttribute('aria-valuenow', String(Math.round(percentage)));
}

function renderCompletion() {
  const workout = timerState.workout;
  const totalReps = workout.reps * workout.sets;
  elements.timerScreen.className = 'screen timer-screen complete';
  elements.completionSummary.hidden = false;
  elements.summaryName.textContent = workout.name;
  elements.summaryTotalTime.textContent = formatTimer(timerState.elapsedMs);
  elements.summaryHangTime.textContent = formatTimer(workout.hangDuration * totalReps * 1000);
  elements.summaryReps.textContent = String(totalReps);
  elements.summarySets.textContent = String(workout.sets);
  renderProgress();
}

function formatTimer(milliseconds) {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function togglePause() {
  if (!timerState || timerState.complete) return;
  const now = performance.now();
  if (timerState.paused) {
    timerState.paused = false;
    timerState.pausedTotalMs += now - timerState.pausedAt;
    timerState.pausedAt = null;
    timerState.endsAt = now + timerState.remainingMs;
    elements.pauseResume.textContent = 'Pause';
  } else {
    timerState.remainingMs = Math.max(0, timerState.endsAt - now);
    timerState.paused = true;
    timerState.pausedAt = now;
    elements.pauseResume.textContent = 'Resume';
    renderTimer();
  }
}

function returnHome() {
  clearInterval(timerId);
  timerId = null;
  timerState = null;
  releaseWakeLock();
  elements.timerScreen.hidden = true;
  elements.completionSummary.hidden = true;
  elements.setupScreen.hidden = false;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

elements.form.addEventListener('submit', (event) => {
  event.preventDefault();
  const workout = readForm();
  if (workout) startWorkout(workout);
});

elements.form.addEventListener('input', updateDurationPreview);

elements.saveButton.addEventListener('click', () => {
  const workout = readForm();
  if (!workout) return;
  const previous = savedWorkouts.map((item) => ({ ...item }));
  if (editingId) {
    const index = savedWorkouts.findIndex((item) => item.id === editingId);
    if (index === -1) return cancelEditing();
    savedWorkouts[index] = { ...workout, id: editingId };
  } else {
    savedWorkouts.push({ ...workout, id: makeId() });
  }
  if (!storeWorkouts()) {
    savedWorkouts = previous;
    elements.formError.textContent = 'This browser could not save the workout.';
    return;
  }
  renderSavedWorkouts();
  if (editingId) cancelEditing();
  else elements.formError.textContent = 'Workout saved.';
});

elements.cancelEdit.addEventListener('click', cancelEditing);
elements.soundEnabled.addEventListener('change', () => {
  soundEnabled = elements.soundEnabled.checked;
  storeSoundPreference();
  updateSoundUI();
  if (soundEnabled) enableAudio();
});
elements.pauseResume.addEventListener('click', togglePause);
elements.reset.addEventListener('click', returnHome);
elements.done.addEventListener('click', returnHome);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && timerState && !timerState.complete && !wakeLock) requestWakeLock();
});

updateSoundUI();
updateDurationPreview();
renderSavedWorkouts();
