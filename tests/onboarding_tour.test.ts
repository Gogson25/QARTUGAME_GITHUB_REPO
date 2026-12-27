import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  GUIDED_TOUR_STEPS,
  ONBOARDING_TOTAL_STEPS,
  advanceOnboardingStep,
  advanceTourStep,
  completeOnboardingState,
  createDefaultOnboardingState,
  createDefaultTourState,
  evaluateFirstRunOnboarding,
  previousTourStep,
  sanitizeOnboardingState,
  sanitizeTourState,
  skipOnboardingState,
  skipTourState,
  startOrRestartTourState,
} from '../src/shared/onboarding.ts';

test('onboarding: evaluates fresh vs existing installations without interrupting existing users', () => {
  // Brand-new installation: no projects, no saved settings, no onboarding record
  assert.deepEqual(
    evaluateFirstRunOnboarding({
      hasPersistedSettings: false,
      existingProjectsCount: 0,
      onboarding: undefined,
    }),
    { shouldShow: true, markExistingSilent: false },
  );

  // Existing installation with projects (even if settings were empty)
  assert.deepEqual(
    evaluateFirstRunOnboarding({
      hasPersistedSettings: false,
      existingProjectsCount: 2,
      onboarding: undefined,
    }),
    { shouldShow: false, markExistingSilent: true },
  );

  // Existing installation with saved settings before onboarding existed
  assert.deepEqual(
    evaluateFirstRunOnboarding({
      hasPersistedSettings: true,
      existingProjectsCount: 0,
      onboarding: undefined,
    }),
    { shouldShow: false, markExistingSilent: true },
  );

  // Completed or skipped onboarding never auto-opens again
  assert.deepEqual(
    evaluateFirstRunOnboarding({
      hasPersistedSettings: true,
      existingProjectsCount: 0,
      onboarding: createDefaultOnboardingState({ status: 'completed' }),
    }),
    { shouldShow: false, markExistingSilent: false },
  );
  assert.deepEqual(
    evaluateFirstRunOnboarding({
      hasPersistedSettings: true,
      existingProjectsCount: 0,
      onboarding: createDefaultOnboardingState({ status: 'skipped', skipped: true }),
    }),
    { shouldShow: false, markExistingSilent: false },
  );

  // In-progress onboarding resumes gracefully
  assert.deepEqual(
    evaluateFirstRunOnboarding({
      hasPersistedSettings: true,
      existingProjectsCount: 0,
      onboarding: createDefaultOnboardingState({ status: 'in_progress', currentStep: 2 }),
    }),
    { shouldShow: true, markExistingSilent: false },
  );
});

test('onboarding: step transitions, skip, complete, and sanitization stay bounded', () => {
  let state = createDefaultOnboardingState();
  state = advanceOnboardingStep(state, 1);
  assert.equal(state.status, 'in_progress');
  assert.equal(state.currentStep, 1);
  assert.deepEqual(state.completedSteps, [0]);

  state = advanceOnboardingStep(state, 99);
  assert.equal(state.currentStep, ONBOARDING_TOTAL_STEPS - 1);

  const completed = completeOnboardingState(state, {
    geminiSkipped: true,
    geminiConfiguredAtOnboarding: false,
  });
  assert.equal(completed.status, 'completed');
  assert.equal(completed.skipped, false);
  assert.equal(completed.geminiSkipped, true);
  assert.equal(completed.completedSteps.length, ONBOARDING_TOTAL_STEPS);
  assert.ok(completed.completedAt);

  const skipped = skipOnboardingState(createDefaultOnboardingState());
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.skipped, true);
  assert.ok(skipped.completedAt);

  const sanitized = sanitizeOnboardingState({
    status: 'invalid' as never,
    currentStep: 99,
    completedSteps: [-1, 0, 1, 1, 42],
  });
  assert.ok(sanitized);
  assert.equal(sanitized?.status, 'not_started');
  assert.equal(sanitized?.currentStep, ONBOARDING_TOTAL_STEPS - 1);
  assert.deepEqual(sanitized?.completedSteps, [0, 1]);
  assert.equal(sanitizeOnboardingState(null), undefined);
});

test('tour: starts, advances through all steps to completion, steps back, skips, and sanitizes safely', () => {
  assert.ok(GUIDED_TOUR_STEPS.length >= 6);
  const seenIds = new Set(GUIDED_TOUR_STEPS.map((s) => s.id));
  assert.equal(seenIds.size, GUIDED_TOUR_STEPS.length, 'Tour step IDs must be unique');

  for (const step of GUIDED_TOUR_STEPS) {
    assert.ok(step.targetSelector.startsWith('[data-tour="'), `Invalid selector for ${step.id}`);
    assert.ok(step.titleKa.length > 0 && step.titleEn.length > 0);
    assert.ok(step.bodyKa.length > 0 && step.bodyEn.length > 0);
  }

  let tour = startOrRestartTourState(0);
  assert.equal(tour.status, 'in_progress');
  assert.equal(tour.currentStepIndex, 0);

  // Previous at index 0 clamps cleanly
  tour = previousTourStep(tour);
  assert.equal(tour.currentStepIndex, 0);

  // Advance across all steps
  for (let i = 0; i < GUIDED_TOUR_STEPS.length; i += 1) {
    tour = advanceTourStep(tour);
  }
  assert.equal(tour.status, 'completed');
  assert.equal(tour.completedStepIds.length, GUIDED_TOUR_STEPS.length);
  assert.ok(tour.completedAt);

  // Skip marks skipped cleanly
  const skipped = skipTourState(createDefaultTourState({ status: 'in_progress', currentStepIndex: 2 }));
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.skipped, true);

  // Sanitization strips unknown step IDs and clamps index
  const sanitized = sanitizeTourState({
    status: 'bogus' as never,
    currentStepIndex: -10,
    completedStepIds: ['sidebar_brand', 'does_not_exist', 'sidebar_brand'],
  });
  assert.ok(sanitized);
  assert.equal(sanitized?.status, 'not_started');
  assert.equal(sanitized?.currentStepIndex, 0);
  assert.deepEqual(sanitized?.completedStepIds, ['sidebar_brand']);
});
