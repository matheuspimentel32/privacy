-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "app_user" (
    "id" SERIAL NOT NULL,
    "object_id" TEXT,
    "name" TEXT,
    "email" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "deleted_at" TIMESTAMPTZ(3),
    "last_login_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "app_user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session" (
    "id" TEXT NOT NULL,
    "user_id" INTEGER,
    "kind" TEXT NOT NULL,
    "csrf_token" TEXT NOT NULL,
    "groups" TEXT[],
    "name_id" TEXT,
    "session_index" TEXT,
    "stage" TEXT NOT NULL DEFAULT 'READY',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "validated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reauth_at" TIMESTAMPTZ(3),

    CONSTRAINT "session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saml_request" (
    "id" TEXT NOT NULL,
    "browser_hash" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "return_to" TEXT NOT NULL,
    "session_id" TEXT,
    "config_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),

    CONSTRAINT "saml_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saml_assertion" (
    "id" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "saml_assertion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "root_account" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "password_hash" TEXT NOT NULL,
    "must_change" BOOLEAN NOT NULL DEFAULT true,
    "totp_secret" TEXT,
    "totp_last_step" BIGINT,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "root_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sso_config" (
    "id" SERIAL NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "metadata_url" TEXT NOT NULL DEFAULT '',
    "idp_issuer" TEXT NOT NULL,
    "login_url" TEXT NOT NULL,
    "logout_url" TEXT NOT NULL DEFAULT '',
    "tenant_id" TEXT NOT NULL,
    "certificates" TEXT[],
    "claims" JSONB NOT NULL,
    "tested_at" TIMESTAMPTZ(3),
    "activated_at" TIMESTAMPTZ(3),
    "updated_by" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sso_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role" (
    "id" SERIAL NOT NULL,
    "key" TEXT,
    "name" TEXT NOT NULL,
    "department_scoped" BOOLEAN NOT NULL DEFAULT false,
    "review_inventory" BOOLEAN NOT NULL DEFAULT false,
    "approve_dpia" BOOLEAN NOT NULL DEFAULT false,
    "export" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by" INTEGER,

    CONSTRAINT "role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permission" (
    "role_id" INTEGER NOT NULL,
    "module" TEXT NOT NULL,
    "level" INTEGER NOT NULL,

    CONSTRAINT "role_permission_pkey" PRIMARY KEY ("role_id","module")
);

-- CreateTable
CREATE TABLE "group_role" (
    "object_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role_id" INTEGER NOT NULL,
    "updated_by" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "group_role_pkey" PRIMARY KEY ("object_id")
);

-- CreateTable
CREATE TABLE "group_department" (
    "object_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "department_id" INTEGER NOT NULL,
    "updated_by" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "group_department_pkey" PRIMARY KEY ("object_id")
);

-- CreateTable
CREATE TABLE "parameter" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by" INTEGER,

    CONSTRAINT "parameter_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "department" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by" INTEGER,

    CONSTRAINT "department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "process" (
    "id" SERIAL NOT NULL,
    "department_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by" INTEGER,

    CONSTRAINT "process_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity" (
    "id" SERIAL NOT NULL,
    "process_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "no_personal_data" BOOLEAN NOT NULL DEFAULT false,
    "role" TEXT,
    "essential" BOOLEAN,
    "disposal" BOOLEAN,
    "encryption" BOOLEAN,
    "dpia_need" TEXT NOT NULL DEFAULT 'TO_ASSESS',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "edited_by" INTEGER,
    "edited_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_option" (
    "activity_id" INTEGER NOT NULL,
    "field" TEXT NOT NULL,
    "item_id" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "activity_option_pkey" PRIMARY KEY ("activity_id","field","item_id")
);

-- CreateTable
CREATE TABLE "activity_review" (
    "id" SERIAL NOT NULL,
    "activity_id" INTEGER NOT NULL,
    "decision" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "actor_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activity_review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "option_list" (
    "key" TEXT NOT NULL,

    CONSTRAINT "option_list_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "option_item" (
    "id" SERIAL NOT NULL,
    "list_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "description_sensitive" TEXT NOT NULL DEFAULT '',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'OFFICIAL',
    "position" INTEGER NOT NULL DEFAULT 0,
    "applies_common" BOOLEAN NOT NULL DEFAULT false,
    "applies_sensitive" BOOLEAN NOT NULL DEFAULT false,
    "marker" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by" INTEGER,

    CONSTRAINT "option_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dpia" (
    "id" SERIAL NOT NULL,
    "series_id" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "current" BOOLEAN NOT NULL DEFAULT true,
    "process_name" TEXT NOT NULL,
    "activity_name" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "department_id" INTEGER,
    "role" TEXT,
    "international_transfer" BOOLEAN,
    "all_data_necessary" BOOLEAN,
    "inherent_p" INTEGER NOT NULL,
    "inherent_i" INTEGER NOT NULL,
    "residual_p" INTEGER NOT NULL,
    "residual_i" INTEGER NOT NULL,
    "justification" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "submitted_by" INTEGER,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "dpia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dpia_option" (
    "dpia_id" INTEGER NOT NULL,
    "field" TEXT NOT NULL,
    "item_id" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "dpia_option_pkey" PRIMARY KEY ("dpia_id","field","item_id")
);

-- CreateTable
CREATE TABLE "dpia_decision" (
    "id" SERIAL NOT NULL,
    "dpia_id" INTEGER NOT NULL,
    "decision" TEXT NOT NULL,
    "opinion" TEXT NOT NULL DEFAULT '',
    "actor_id" INTEGER,
    "by_substitute" BOOLEAN NOT NULL DEFAULT false,
    "inherent_level" INTEGER,
    "residual_p" INTEGER,
    "residual_i" INTEGER,
    "residual_level" INTEGER,
    "previous_level" INTEGER,
    "matrix_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dpia_decision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_matrix_version" (
    "id" SERIAL NOT NULL,
    "matrix" JSONB NOT NULL,
    "created_by" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "risk_matrix_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "step_label" (
    "module" TEXT NOT NULL,
    "names" TEXT[],
    "version" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by" INTEGER,

    CONSTRAINT "step_label_pkey" PRIMARY KEY ("module")
);

-- CreateTable
CREATE TABLE "field_config" (
    "module" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "label" TEXT,
    "help" TEXT,
    "visible" BOOLEAN NOT NULL DEFAULT true,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by" INTEGER,

    CONSTRAINT "field_config_pkey" PRIMARY KEY ("module","field")
);

-- CreateTable
CREATE TABLE "custom_field" (
    "id" SERIAL NOT NULL,
    "module" TEXT NOT NULL,
    "step" INTEGER NOT NULL DEFAULT 0,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by" INTEGER,

    CONSTRAINT "custom_field_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_value" (
    "id" SERIAL NOT NULL,
    "field_id" INTEGER NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" INTEGER NOT NULL,
    "text" TEXT,
    "item_id" INTEGER,

    CONSTRAINT "custom_value_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subject_request" (
    "id" SERIAL NOT NULL,
    "holder_reference" TEXT NOT NULL,
    "link_id" INTEGER NOT NULL,
    "nature_id" INTEGER NOT NULL,
    "channel_id" INTEGER NOT NULL,
    "received_at" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "evidence_ref" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "identity_confirmed_at" TIMESTAMPTZ(3),
    "identity_confirmed_by" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "subject_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subject_interaction" (
    "id" SERIAL NOT NULL,
    "request_id" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "evidence_ref" TEXT NOT NULL DEFAULT '',
    "actor_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subject_interaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification" (
    "user_id" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "read_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_pkey" PRIMARY KEY ("user_id","key")
);

-- CreateTable
CREATE TABLE "audit_event" (
    "id" BIGINT NOT NULL,
    "timestamp_utc" TIMESTAMPTZ(3) NOT NULL,
    "actor_user_id" INTEGER,
    "actor_type" TEXT NOT NULL,
    "actor_roles" TEXT[],
    "auth_method" TEXT,
    "session_ref" TEXT,
    "ip" TEXT,
    "user_agent" TEXT,
    "method" TEXT,
    "route" TEXT,
    "correlation_id" TEXT,
    "module" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entity_type" TEXT,
    "entity_id" TEXT,
    "before" JSONB,
    "after" JSONB,
    "result" TEXT NOT NULL,
    "reason" TEXT,
    "severity" INTEGER NOT NULL,
    "prev_hash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,

    CONSTRAINT "audit_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "siem_outbox" (
    "event_id" BIGINT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "delivered_at" TIMESTAMPTZ(3),
    "next_try_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "siem_outbox_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "export_file" (
    "id" TEXT NOT NULL,
    "user_id" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "file_name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "object_key" TEXT,
    "size" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "export_file_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backup_snapshot" (
    "id" SERIAL NOT NULL,
    "reason" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "created_by" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "backup_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_key" (
    "key" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_key_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "app_user_object_id_key" ON "app_user"("object_id");

-- CreateIndex
CREATE INDEX "session_user_id_idx" ON "session"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "role_key_key" ON "role"("key");

-- CreateIndex
CREATE UNIQUE INDEX "role_name_key" ON "role"("name");

-- CreateIndex
CREATE UNIQUE INDEX "department_name_key_key" ON "department"("name_key");

-- CreateIndex
CREATE UNIQUE INDEX "process_department_id_name_key_key" ON "process"("department_id", "name_key");

-- CreateIndex
CREATE INDEX "activity_status_idx" ON "activity"("status");

-- CreateIndex
CREATE UNIQUE INDEX "activity_process_id_name_key_key" ON "activity"("process_id", "name_key");

-- CreateIndex
CREATE INDEX "activity_option_item_id_idx" ON "activity_option"("item_id");

-- CreateIndex
CREATE INDEX "activity_review_activity_id_idx" ON "activity_review"("activity_id");

-- CreateIndex
CREATE UNIQUE INDEX "option_item_marker_key" ON "option_item"("marker");

-- CreateIndex
CREATE UNIQUE INDEX "option_item_list_key_name_key_key" ON "option_item"("list_key", "name_key");

-- CreateIndex
CREATE INDEX "dpia_current_status_idx" ON "dpia"("current", "status");

-- CreateIndex
CREATE UNIQUE INDEX "dpia_series_id_revision_key" ON "dpia"("series_id", "revision");

-- CreateIndex
CREATE INDEX "dpia_option_item_id_idx" ON "dpia_option"("item_id");

-- CreateIndex
CREATE INDEX "dpia_decision_dpia_id_idx" ON "dpia_decision"("dpia_id");

-- CreateIndex
CREATE INDEX "custom_value_entity_type_entity_id_idx" ON "custom_value"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "subject_request_status_due_date_idx" ON "subject_request"("status", "due_date");

-- CreateIndex
CREATE INDEX "subject_interaction_request_id_idx" ON "subject_interaction"("request_id");

-- CreateIndex
CREATE UNIQUE INDEX "audit_event_hash_key" ON "audit_event"("hash");

-- CreateIndex
CREATE INDEX "audit_event_timestamp_utc_idx" ON "audit_event"("timestamp_utc");

-- CreateIndex
CREATE INDEX "export_file_expires_at_idx" ON "export_file"("expires_at");

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permission" ADD CONSTRAINT "role_permission_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_role" ADD CONSTRAINT "group_role_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_department" ADD CONSTRAINT "group_department_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process" ADD CONSTRAINT "process_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity" ADD CONSTRAINT "activity_process_id_fkey" FOREIGN KEY ("process_id") REFERENCES "process"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_option" ADD CONSTRAINT "activity_option_activity_id_fkey" FOREIGN KEY ("activity_id") REFERENCES "activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_option" ADD CONSTRAINT "activity_option_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "option_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_review" ADD CONSTRAINT "activity_review_activity_id_fkey" FOREIGN KEY ("activity_id") REFERENCES "activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "option_item" ADD CONSTRAINT "option_item_list_key_fkey" FOREIGN KEY ("list_key") REFERENCES "option_list"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dpia" ADD CONSTRAINT "dpia_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dpia_option" ADD CONSTRAINT "dpia_option_dpia_id_fkey" FOREIGN KEY ("dpia_id") REFERENCES "dpia"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dpia_option" ADD CONSTRAINT "dpia_option_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "option_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dpia_decision" ADD CONSTRAINT "dpia_decision_dpia_id_fkey" FOREIGN KEY ("dpia_id") REFERENCES "dpia"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dpia_decision" ADD CONSTRAINT "dpia_decision_matrix_id_fkey" FOREIGN KEY ("matrix_id") REFERENCES "risk_matrix_version"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_value" ADD CONSTRAINT "custom_value_field_id_fkey" FOREIGN KEY ("field_id") REFERENCES "custom_field"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_value" ADD CONSTRAINT "custom_value_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "option_item"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subject_request" ADD CONSTRAINT "subject_request_link_id_fkey" FOREIGN KEY ("link_id") REFERENCES "option_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subject_request" ADD CONSTRAINT "subject_request_nature_id_fkey" FOREIGN KEY ("nature_id") REFERENCES "option_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subject_request" ADD CONSTRAINT "subject_request_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "option_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subject_interaction" ADD CONSTRAINT "subject_interaction_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "subject_request"("id") ON DELETE CASCADE ON UPDATE CASCADE;
