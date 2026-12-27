import * as Schema from "effect/Schema";

export class ReviewError extends Schema.TaggedError<ReviewError>()("ReviewError", {
  detail: Schema.String,
}) {
  override get message() {
    return this.detail;
  }
}

export const reviewError = (detail: string) => new ReviewError({ detail });
