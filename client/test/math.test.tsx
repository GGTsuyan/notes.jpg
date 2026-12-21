import { type StudyData } from '@notes-jpg/shared';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { MathPreview, MathText } from '../src/components/MathText';
import { loadMathRenderer, texToTree } from '../src/lib/math';
import { sampleStudyData } from './fixtures/studyData';
import { renderApp } from './helpers';

const MATHML = 'http://www.w3.org/1998/Math/MathML';

describe('math rendering (D94)', () => {
  it('renders $…$ as native MathML once the renderer has loaded', async () => {
    const { container } = render(
      <p>
        <MathText text="Speed: $v = \frac{d}{t}$ in m/s" />
      </p>,
    );
    // Raw source first, then MathML.
    await waitFor(() => expect(container.querySelector('math')).not.toBeNull());
    const math = container.querySelector('math')!;
    expect(math.namespaceURI).toBe(MATHML);
    expect(math.querySelector('mfrac')).not.toBeNull();
    expect(container.textContent).toMatch(/^Speed: .*in m\/s$/);
    // No inline styles or classes from the renderer (CSP style-src 'self').
    expect(container.querySelector('[style]')).toBeNull();
    expect(container.querySelectorAll('math [class]')).toHaveLength(0);
  });

  it('leaves text without math exactly as it was', () => {
    for (const text of [
      'Ang mitochondria ay powerhouse ng cell.',
      'Costs $5 and $10 (₱500)',
      'Art. 3, Sec. 1 — provisions',
    ]) {
      const { container, unmount } = render(
        <p>
          <MathText text={text} />
        </p>,
      );
      expect(container.innerHTML).toBe(`<p>${text}</p>`);
      unmount();
    }
  });

  it('shows malformed LaTeX as its raw text and never throws', async () => {
    const renderer = await loadMathRenderer();
    expect(renderer).not.toBeNull();
    expect(texToTree(renderer!, '\\frac{1}{', false)).toBeNull();
    const { container } = render(
      <p>
        <MathText text="Bad $\frac{1}{$ but good $x^2$" />
      </p>,
    );
    await waitFor(() => expect(container.querySelector('math')).not.toBeNull());
    expect(container.textContent).toContain('Bad $\\frac{1}{$ but good');
    expect(container.querySelectorAll('math')).toHaveLength(1);
  });

  it('turns \\$ into a dollar sign', () => {
    const { container } = render(
      <p>
        <MathText text="Kit: \$5" />
      </p>,
    );
    expect(container.textContent).toBe('Kit: $5');
  });

  it('shows a live preview only for fields with math', async () => {
    const { container, rerender } = render(<MathPreview text="plain words" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<MathPreview text="$$a = g(\sin\theta - \mu_k\cos\theta)$$" />);
    expect(screen.getByText('Preview')).toBeInTheDocument();
    await waitFor(() => expect(container.querySelector('.math-display math')).not.toBeNull());
  });

  it('renders math in Review card previews, in idle fields and under the field being edited', async () => {
    const data: StudyData = {
      ...sampleStudyData,
      flashcards: [
        {
          id: 'f1',
          front: 'Acceleration on an incline?',
          back: '$a = g(\\sin\\theta - \\mu_k\\cos\\theta)$',
        },
      ],
    };
    const user = userEvent.setup();
    const { container } = renderApp('/review', { initialState: { studyData: data } });
    await user.click(screen.getByRole('tab', { name: /Flashcards/ }));
    const card = screen.getByRole('button', { name: /^Edit Flashcard 1/ });
    await waitFor(() => expect(card.querySelector('math')).not.toBeNull());

    await user.click(card);
    const back = screen.getByLabelText('Back');
    // Not being edited: the rendered text is shown, the preview isn't needed.
    expect(container.querySelector(`#${back.id}-view math, #${back.id}-view`)).not.toBeNull();
    expect(container.querySelector(`#${back.id}-math`)).toBeNull();
    await user.click(back);
    expect(back).toHaveValue('$a = g(\\sin\\theta - \\mu_k\\cos\\theta)$'); // editing stays raw text
    await waitFor(() => expect(container.querySelector(`#${back.id}-math math`)).not.toBeNull());
    await user.clear(back);
    await user.type(back, 'no math now');
    expect(container.querySelector(`#${back.id}-math`)).toBeNull();
  });
});
