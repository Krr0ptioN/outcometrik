from django.contrib import admin

from .models import Job, OutboxMessage, SchedulerLease, WorkerFailure

admin.site.register(Job)
admin.site.register(OutboxMessage)
admin.site.register(SchedulerLease)
admin.site.register(WorkerFailure)
