locals {
  database_url_parameter_name = "/${var.project_name}/database-url"
  database_url_parameter_arn  = "arn:${data.aws_partition.current.partition}:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter${local.database_url_parameter_name}"
}
