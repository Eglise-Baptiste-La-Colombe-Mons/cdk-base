import {
	type aws_apigatewayv2,
	aws_cloudwatch,
	aws_cloudwatch_actions,
	type aws_lambda,
	aws_sns,
	aws_sns_subscriptions,
	Duration,
} from "aws-cdk-lib";
import type { Construct } from "constructs";

export interface AlarmTopicProps extends aws_sns.TopicProps {
	readonly email?: string;
	readonly period?: Duration;
}

export class AlarmTopic extends aws_sns.Topic {
	private readonly alarmScope: Construct;
	private readonly period: Duration;
	private readonly metricOptions: aws_cloudwatch.MetricOptions;
	private readonly action: aws_cloudwatch_actions.SnsAction;

	constructor(scope: Construct, id: string, props: AlarmTopicProps = {}) {
		const { email, period = Duration.minutes(5), ...topicProps } = props;
		super(scope, id, topicProps);

		this.alarmScope = scope;
		this.period = period;
		this.metricOptions = { period, statistic: "Sum" };
		this.action = new aws_cloudwatch_actions.SnsAction(this);
		if (email) {
			this.addSubscription(new aws_sns_subscriptions.EmailSubscription(email));
		}
	}

	alarmOnHttpApiServerErrors(id: string, httpApi: aws_apigatewayv2.IHttpApi): aws_cloudwatch.Alarm {
		return this.alarmOnAny(
			id,
			httpApi.metricServerError(this.metricOptions),
			`The API returned at least one 5xx response over ${this.period.toHumanString()}.`,
		);
	}

	alarmOnFunctionFailures(fn: aws_lambda.IFunction): aws_cloudwatch.Alarm[] {
		const id = fn.node.id;
		const over = this.period.toHumanString();
		return [
			this.alarmOnAny(
				`${id}ErrorsAlarm`,
				fn.metricErrors(this.metricOptions),
				`${id} failed (unhandled error or timeout) over ${over}.`,
			),
			this.alarmOnAny(
				`${id}ThrottlesAlarm`,
				fn.metricThrottles(this.metricOptions),
				`${id} was throttled by Lambda over ${over}.`,
			),
		];
	}

	private alarmOnAny(
		id: string,
		metric: aws_cloudwatch.Metric,
		description: string,
	): aws_cloudwatch.Alarm {
		const alarm = metric.createAlarm(this.alarmScope, id, {
			threshold: 0,
			comparisonOperator: aws_cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
			evaluationPeriods: 1,
			treatMissingData: aws_cloudwatch.TreatMissingData.NOT_BREACHING,
			alarmDescription: description,
		});
		alarm.addAlarmAction(this.action);
		return alarm;
	}
}
