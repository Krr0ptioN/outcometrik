import type { ComponentProps, ReactNode } from 'react';
import { Field, FieldLabel } from './field';
import { Input } from './input';

type InputFieldProps = Omit<ComponentProps<typeof Input>, 'id'> & {
  children?: ReactNode;
  fieldProps?: Omit<ComponentProps<typeof Field>, 'children'>;
  id: string;
  label: ReactNode;
};

function InputField({
  children,
  fieldProps,
  id,
  label,
  ...inputProps
}: InputFieldProps) {
  return (
    <Field {...fieldProps}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input {...inputProps} id={id} />
      {children}
    </Field>
  );
}

export type TextFieldProps = Omit<InputFieldProps, 'type'>;

function TextField({ id, label, ...props }: TextFieldProps) {
  return <InputField {...props} id={id} label={label} type="text" />;
}

export type EmailFieldProps = Omit<
  InputFieldProps,
  'autoComplete' | 'maxLength' | 'name' | 'type'
> & {
  autoComplete?: ComponentProps<'input'>['autoComplete'];
  maxLength?: number;
  name?: string;
};

function EmailField({
  autoComplete = 'email',
  id,
  label,
  maxLength = 254,
  name = 'email',
  ...props
}: EmailFieldProps) {
  return (
    <InputField
      {...props}
      autoComplete={autoComplete}
      id={id}
      label={label}
      maxLength={maxLength}
      name={name}
      type="email"
    />
  );
}

type PersonNameFieldProps = Omit<
  TextFieldProps,
  'autoComplete' | 'label' | 'maxLength' | 'name'
> & {
  autoComplete?: ComponentProps<'input'>['autoComplete'];
  label?: ReactNode;
  maxLength?: number;
  name?: string;
};

export type FirstNameFieldProps = PersonNameFieldProps;

function FirstNameField({
  autoComplete = 'given-name',
  label = 'First name',
  maxLength = 150,
  name = 'first_name',
  ...props
}: FirstNameFieldProps) {
  return (
    <TextField
      {...props}
      autoComplete={autoComplete}
      label={label}
      maxLength={maxLength}
      name={name}
    />
  );
}

export type LastNameFieldProps = PersonNameFieldProps;

function LastNameField({
  autoComplete = 'family-name',
  label = 'Last name',
  maxLength = 150,
  name = 'last_name',
  ...props
}: LastNameFieldProps) {
  return (
    <TextField
      {...props}
      autoComplete={autoComplete}
      label={label}
      maxLength={maxLength}
      name={name}
    />
  );
}

export { EmailField, FirstNameField, LastNameField, TextField };
