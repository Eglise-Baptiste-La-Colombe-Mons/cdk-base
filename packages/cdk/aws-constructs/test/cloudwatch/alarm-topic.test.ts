import { aws_apigatewayv2, aws_lambda, Duration } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { cloudwatch } from "../../src";
import { createStack } from "../helpers";

const ALARM = "AWS::CloudWatch::Alarm";

function inlineFunction(stack: ReturnType<typeof createStack>, id: string): aws_lambda.Function {
	return new aws_lambda.Function(stack, id, {
		runtime: aws_lambda.Runtime.NODEJS_24_X,
		handler: "index.handler",
		code: aws_lambda.Code.fromInline("exports.handler = async () => {};"),
	});
}

describe("cloudwatch.AlarmTopic", () => {
	it("crée le topic et abonne l'email", () => {
		const stack = createStack();
		new cloudwatch.AlarmTopic(stack, "ExampleAlarmTopic", {
			displayName: "Example API",
			email: "alerts@example.com",
		});

		const template = Template.fromStack(stack);
		template.hasResourceProperties("AWS::SNS::Topic", { DisplayName: "Example API" });
		template.hasResourceProperties("AWS::SNS::Subscription", {
			Protocol: "email",
			Endpoint: "alerts@example.com",
		});
	});

	it("n'abonne personne sans email", () => {
		const stack = createStack();
		new cloudwatch.AlarmTopic(stack, "ExampleAlarmTopic");

		Template.fromStack(stack).resourceCountIs("AWS::SNS::Subscription", 0);
	});

	it("alarme dès la première erreur 5xx de l'API, sur 5 minutes", () => {
		const stack = createStack();
		const topic = new cloudwatch.AlarmTopic(stack, "ExampleAlarmTopic");
		const httpApi = new aws_apigatewayv2.HttpApi(stack, "ExampleHttpApi");
		topic.alarmOnHttpApiServerErrors("ExampleApiServerErrorsAlarm", httpApi);

		Template.fromStack(stack).hasResourceProperties(ALARM, {
			MetricName: "5xx",
			Namespace: "AWS/ApiGateway",
			Statistic: "Sum",
			Period: 300,
			Threshold: 0,
			ComparisonOperator: "GreaterThanThreshold",
			EvaluationPeriods: 1,
			TreatMissingData: "notBreaching",
			AlarmDescription: "The API returned at least one 5xx response over 5 minutes.",
			AlarmActions: [Match.objectLike({ Ref: Match.stringLikeRegexp("ExampleAlarmTopic") })],
		});
	});

	it("alarme sur les erreurs et le throttling d'une fonction, avec des ids dérivés de la fonction", () => {
		const stack = createStack();
		const topic = new cloudwatch.AlarmTopic(stack, "ExampleAlarmTopic");
		const alarms = topic.alarmOnFunctionFailures(inlineFunction(stack, "ExampleFunction"));

		expect(alarms.map((alarm) => alarm.node.id)).toEqual([
			"ExampleFunctionErrorsAlarm",
			"ExampleFunctionThrottlesAlarm",
		]);
		const template = Template.fromStack(stack);
		template.hasResourceProperties(ALARM, {
			MetricName: "Errors",
			AlarmDescription: "ExampleFunction failed (unhandled error or timeout) over 5 minutes.",
		});
		template.hasResourceProperties(ALARM, {
			MetricName: "Throttles",
			AlarmDescription: "ExampleFunction was throttled by Lambda over 5 minutes.",
		});
	});

	it("crée les alarmes dans le scope parent, à côté du topic", () => {
		const stack = createStack();
		const topic = new cloudwatch.AlarmTopic(stack, "ExampleAlarmTopic");
		const [alarm] = topic.alarmOnFunctionFailures(inlineFunction(stack, "ExampleFunction"));

		expect(alarm?.node.scope).toBe(stack);
	});

	it("laisse le projet changer la période", () => {
		const stack = createStack();
		const topic = new cloudwatch.AlarmTopic(stack, "ExampleAlarmTopic", {
			period: Duration.minutes(1),
		});
		topic.alarmOnHttpApiServerErrors(
			"ExampleApiServerErrorsAlarm",
			new aws_apigatewayv2.HttpApi(stack, "ExampleHttpApi"),
		);

		Template.fromStack(stack).hasResourceProperties(ALARM, {
			Period: 60,
			AlarmDescription: "The API returned at least one 5xx response over 1 minute.",
		});
	});
});
