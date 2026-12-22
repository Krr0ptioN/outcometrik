output "instance_id" {
  description = "Set as the GitHub Actions variable AWS_INSTANCE_ID."
  value       = aws_instance.api.id
}

output "public_ip" {
  description = "Create an A record for api_domain pointing to this address. The address can change if the instance is replaced."
  value       = aws_instance.api.public_ip
}

output "database_url_parameter_name" {
  description = "Create a SecureString parameter with this name containing the Neon pooled connection URL."
  value       = local.database_url_parameter_name
}

output "django_secret_parameter_name" {
  description = "SSM SecureString parameter name for the generated Django signing key."
  value       = aws_ssm_parameter.django_secret.name
}

output "app_log_group_name" {
  description = "CloudWatch log group used by the API container."
  value       = aws_cloudwatch_log_group.app.name
}

output "github_deploy_role_arn" {
  description = "Set as the GitHub Actions variable AWS_DEPLOY_ROLE_ARN."
  value       = aws_iam_role.github_deploy.arn
}

output "aws_region" {
  description = "Set as the GitHub Actions variable AWS_REGION."
  value       = var.aws_region
}

output "api_domain" {
  value = var.api_domain
}
