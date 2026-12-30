/** A problem with a business project. The message says what is wrong and where; `hint` says what to do. */
export class ProjectError extends Error {
  file?: string;
  hint?: string;

  constructor(message: string, options: { file?: string; hint?: string } = {}) {
    super(message);
    this.name = "ProjectError";
    this.file = options.file;
    this.hint = options.hint;
  }
}
