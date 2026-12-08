export type Value = number | string | boolean | null;

export type Expr =
  | { readonly kind: "literal"; readonly value: Value }
  | { readonly kind: "column"; readonly table: string | null; readonly name: string }
  | { readonly kind: "unary"; readonly op: "-" | "not"; readonly operand: Expr }
  | { readonly kind: "binary"; readonly op: BinaryOp; readonly left: Expr; readonly right: Expr }
  | { readonly kind: "isNull"; readonly negated: boolean; readonly operand: Expr }
  | {
      readonly kind: "isDistinct";
      readonly negated: boolean;
      readonly left: Expr;
      readonly right: Expr;
    }
  | {
      readonly kind: "inList";
      readonly negated: boolean;
      readonly operand: Expr;
      readonly items: ReadonlyArray<Expr>;
    }
  | {
      readonly kind: "inQuery";
      readonly negated: boolean;
      readonly operand: Expr;
      readonly query: Select;
    }
  | { readonly kind: "exists"; readonly query: Select }
  | { readonly kind: "scalar"; readonly query: Select }
  | {
      readonly kind: "call";
      readonly name: string;
      readonly args: ReadonlyArray<Expr>;
      readonly star: boolean;
      readonly distinct: boolean;
    };

export type BinaryOp =
  | "+"
  | "-"
  | "*"
  | "/"
  | "%"
  | "="
  | "<>"
  | "<"
  | "<="
  | ">"
  | ">="
  | "and"
  | "or";

export interface TableRef {
  readonly table: string;
  readonly alias: string;
}

export interface JoinClause extends TableRef {
  readonly kind: "inner" | "left";
  readonly on: Expr;
}

export interface OrderItem {
  readonly expr: Expr;
  readonly desc: boolean;
  readonly nulls: "first" | "last" | null;
}

export interface Select {
  readonly distinct: boolean;
  readonly items: ReadonlyArray<{ readonly expr: Expr; readonly alias: string | null }> | "*";
  readonly from: TableRef | null;
  readonly joins: ReadonlyArray<JoinClause>;
  readonly where: Expr | null;
  readonly groupBy: ReadonlyArray<Expr>;
  readonly having: Expr | null;
  readonly orderBy: ReadonlyArray<OrderItem>;
  readonly limit: number | null;
  readonly offset: number | null;
}
