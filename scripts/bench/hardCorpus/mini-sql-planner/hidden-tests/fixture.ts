import { Database } from "../src/index.ts";

export const shop = () => {
  const db = new Database();
  db.createTable("customers", ["id", "name", "city"]);
  db.createTable("orders", ["id", "customer_id", "total", "status"]);
  db.createTable("items", ["order_id", "sku", "qty"]);
  db.insert("customers", [
    { id: 1, name: "ada", city: "london" },
    { id: 2, name: "bob", city: null },
    { id: 3, name: "cy", city: "paris" },
    { id: 4, name: "dee", city: "london" },
  ]);
  db.insert("orders", [
    { id: 10, customer_id: 1, total: 50, status: "paid" },
    { id: 11, customer_id: 1, total: 20, status: "open" },
    { id: 12, customer_id: 2, total: null, status: "paid" },
    { id: 13, customer_id: 3, total: 70, status: "paid" },
    { id: 14, customer_id: null, total: 5, status: "open" },
  ]);
  db.insert("items", [
    { order_id: 10, sku: "pen", qty: 2 },
    { order_id: 10, sku: "ink", qty: 1 },
    { order_id: 13, sku: "pen", qty: 5 },
  ]);
  return db;
};

export const rows = (db: Database, sql: string) => db.query(sql).rows;
