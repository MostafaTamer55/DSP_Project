import type { Question } from '../types';

// SAMPLE DATA ONLY. Real questions are authored from the exam-bank PDFs (see docs/ASSESSMENT_ENGINE.md).
export const sampleQuestions: Question[] = [
  {
    id: 'dsp-l06-001', subject: 'DSP', lectureId: 'l6', type: 'mcq', difficulty: 1,
    tags: ['z-transform', 'stability'],
    prompt: 'A causal LTI system is BIBO stable iff all poles of $H(z)$ lie where?',
    options: ['Outside the unit circle', 'Strictly inside the unit circle', 'On the real axis', 'At the origin only'],
    correctIndex: 1,
    explanation: 'Causal means ROC is $|z| > \\max|p_i|$. Stability needs the ROC to contain $|z|=1$, so every pole has $|p_i|<1$.',
  },
  {
    id: 'dsp-l08-001', subject: 'DSP', lectureId: 'l8', type: 'mcq', difficulty: 1,
    tags: ['fft', 'complexity'],
    prompt: 'Complexity of a direct $N$-point DFT vs radix-2 FFT?',
    options: ['$O(N)$ vs $O(\\log N)$', '$O(N^2)$ vs $O(N\\log_2 N)$', '$O(N\\log N)$ vs $O(N^2)$', '$O(2^N)$ vs $O(N^2)$'],
    correctIndex: 1,
    explanation: 'Direct DFT needs $N^2$ complex multiplies; radix-2 FFT needs $(N/2)\\log_2 N$.',
  },
  {
    id: 'dsp-l07-001', subject: 'DSP', lectureId: 'l7', type: 'true_false', difficulty: 2,
    tags: ['dft', 'circular-convolution'],
    prompt: 'Multiplying two $N$-point DFTs corresponds to circular convolution of the sequences.',
    correct: true,
    explanation: 'Product in the DFT domain equals $N$-point circular convolution in time.',
  },
  {
    id: 'dsp-l08-002', subject: 'DSP', lectureId: 'l8', type: 'numeric', difficulty: 1,
    tags: ['fft', 'stages'],
    prompt: 'How many butterfly stages does a radix-2 FFT of size $N=16$ have?',
    correctValue: 4, tolerance: 0,
    explanation: '$\\log_2 16 = 4$.',
  },
];
