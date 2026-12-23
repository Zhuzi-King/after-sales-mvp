CREATE INDEX "work_orders_order_type_created_at_idx" ON "work_orders"("order_type", "created_at");
CREATE INDEX "work_orders_source_created_at_idx" ON "work_orders"("source", "created_at");
CREATE INDEX "work_orders_assignee_id_created_at_idx" ON "work_orders"("assignee_id", "created_at");
CREATE INDEX "work_orders_store_id_created_at_idx" ON "work_orders"("store_id", "created_at");
CREATE INDEX "work_orders_priority_created_at_idx" ON "work_orders"("priority", "created_at");
CREATE INDEX "work_order_events_to_assignee_id_work_order_id_idx" ON "work_order_events"("to_assignee_id", "work_order_id");
