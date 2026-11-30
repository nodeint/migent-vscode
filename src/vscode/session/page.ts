import { text } from '../../text';
import { type PageDescriptor } from '../webview/page';

/** The Session page's styles and scripts, in load order. */
export const SESSION_PAGE: PageDescriptor = {
  folder: 'session',
  styles: ['session.css', 'overview.css'],
  scripts: [
    'sessionCopy.js',
    'overviewCopy.js',
    'resultsCopy.js',
    'metricsCopy.js',
    'sessionWorkflowCopy.js',
    'questionsCopy.js',
    'sessionHeader.js',
    'overviewProgress.js',
    'summary.js',
    'overview.js',
    'results.js',
    'metrics.js',
    'workflow.js',
    'questions.js',
    'session.js',
  ],
  title: text('shell.sessionPanel'),
  modules: {
    folder: 'workfloweditor',
    styles: ['workflowForm.css'],
    scripts: ['workflowCopy.js', 'workflowModel.js', 'workflowForm.js'],
  },
};
