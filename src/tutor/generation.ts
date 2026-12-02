import { generateLessonContent } from './api';
import { setLessonContent } from './state';
import {
  getGenerationStatus,
  getTutorState,
  setGenerationStatus,
  updateTutorState,
} from './tutorStore';
import type { Lesson } from './types';
import { validateLessonContent } from './validator';

/**
 * Generates and validates a lesson's content in the background.
 *
 * Runs outside React so the result is stored even if the learner leaves the
 * Lesson tab meanwhile. A lesson that fails validation is regenerated once;
 * a second failure is reported so the learner can retry or use Quick quiz.
 */

const MAX_ATTEMPTS = 2;

export function ensureLessonContent(lessonId: string) {
  const lesson = getTutorState().lessons.find((item) => item.id === lessonId);
  if (!lesson || lesson.content) return;
  if (getGenerationStatus(lessonId)?.status === 'loading') return;

  setGenerationStatus(lessonId, { status: 'loading', message: '' });
  void generate(lesson);
}

async function generate(lesson: Lesson) {
  let lastProblem = '';

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const raw = await generateLessonContent(lesson);
      const result = validateLessonContent(raw, lesson.targetWords, {
        motherTongue: lesson.motherTongue,
        learningLanguage: lesson.languageName,
      });

      if (result.content) {
        if (result.issues.length && __DEV__) {
          console.info('[tutor] lesson accepted with issues:', result.issues);
        }
        updateTutorState((state) =>
          setLessonContent(state, lesson.id, result.content!, result.objective),
        );
        setGenerationStatus(lesson.id, null);
        return;
      }
      lastProblem = `The generated lesson was incomplete (${result.issues.join('; ')}).`;
    } catch (error) {
      // Network, budget or server errors will not fix themselves on an
      // immediate retry, and every retry costs money: stop here.
      setGenerationStatus(lesson.id, {
        status: 'error',
        message: error instanceof Error ? error.message : 'Lesson generation failed.',
      });
      return;
    }
  }

  setGenerationStatus(lesson.id, { status: 'error', message: lastProblem });
}
