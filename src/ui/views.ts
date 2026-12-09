import type { ReactNode } from 'react';
import { STAGING_HINTS, StagingView } from './staging-view.js';
import type { ViewProps } from './view.js';

export type ViewId = 'staging';

export type ViewDefinition = {
  id: ViewId;
  /** Key that switches to the view. */
  key: string;
  title: string;
  /** Keys of the view, for the bottom line. */
  hints: string;
  component: (props: ViewProps) => ReactNode;
};

/** The views of the app, in the order of their tabs. */
export const VIEWS: readonly ViewDefinition[] = [
  {
    id: 'staging',
    key: '1',
    title: 'Staging',
    hints: STAGING_HINTS,
    component: StagingView,
  },
];
