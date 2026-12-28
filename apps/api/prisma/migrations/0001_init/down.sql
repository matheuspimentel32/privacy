-- DropForeignKey
ALTER TABLE "public"."session" DROP CONSTRAINT "session_user_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."role_permission" DROP CONSTRAINT "role_permission_role_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."group_role" DROP CONSTRAINT "group_role_role_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."group_department" DROP CONSTRAINT "group_department_department_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."process" DROP CONSTRAINT "process_department_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."activity" DROP CONSTRAINT "activity_process_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."activity_option" DROP CONSTRAINT "activity_option_activity_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."activity_option" DROP CONSTRAINT "activity_option_item_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."activity_review" DROP CONSTRAINT "activity_review_activity_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."option_item" DROP CONSTRAINT "option_item_list_key_fkey";

-- DropForeignKey
ALTER TABLE "public"."dpia" DROP CONSTRAINT "dpia_department_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."dpia_option" DROP CONSTRAINT "dpia_option_dpia_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."dpia_option" DROP CONSTRAINT "dpia_option_item_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."dpia_decision" DROP CONSTRAINT "dpia_decision_dpia_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."dpia_decision" DROP CONSTRAINT "dpia_decision_matrix_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."custom_value" DROP CONSTRAINT "custom_value_field_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."custom_value" DROP CONSTRAINT "custom_value_item_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."subject_request" DROP CONSTRAINT "subject_request_link_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."subject_request" DROP CONSTRAINT "subject_request_nature_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."subject_request" DROP CONSTRAINT "subject_request_channel_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."subject_interaction" DROP CONSTRAINT "subject_interaction_request_id_fkey";

-- DropTable
DROP TABLE "public"."app_user";

-- DropTable
DROP TABLE "public"."session";

-- DropTable
DROP TABLE "public"."saml_request";

-- DropTable
DROP TABLE "public"."saml_assertion";

-- DropTable
DROP TABLE "public"."root_account";

-- DropTable
DROP TABLE "public"."sso_config";

-- DropTable
DROP TABLE "public"."role";

-- DropTable
DROP TABLE "public"."role_permission";

-- DropTable
DROP TABLE "public"."group_role";

-- DropTable
DROP TABLE "public"."group_department";

-- DropTable
DROP TABLE "public"."parameter";

-- DropTable
DROP TABLE "public"."department";

-- DropTable
DROP TABLE "public"."process";

-- DropTable
DROP TABLE "public"."activity";

-- DropTable
DROP TABLE "public"."activity_option";

-- DropTable
DROP TABLE "public"."activity_review";

-- DropTable
DROP TABLE "public"."option_list";

-- DropTable
DROP TABLE "public"."option_item";

-- DropTable
DROP TABLE "public"."dpia";

-- DropTable
DROP TABLE "public"."dpia_option";

-- DropTable
DROP TABLE "public"."dpia_decision";

-- DropTable
DROP TABLE "public"."risk_matrix_version";

-- DropTable
DROP TABLE "public"."step_label";

-- DropTable
DROP TABLE "public"."field_config";

-- DropTable
DROP TABLE "public"."custom_field";

-- DropTable
DROP TABLE "public"."custom_value";

-- DropTable
DROP TABLE "public"."subject_request";

-- DropTable
DROP TABLE "public"."subject_interaction";

-- DropTable
DROP TABLE "public"."notification";

-- DropTable
DROP TABLE "public"."audit_event";

-- DropTable
DROP TABLE "public"."siem_outbox";

-- DropTable
DROP TABLE "public"."export_file";

-- DropTable
DROP TABLE "public"."backup_snapshot";

-- DropTable
DROP TABLE "public"."idempotency_key";
